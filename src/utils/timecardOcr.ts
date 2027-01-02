import { invoke } from "@tauri-apps/api/core";
import { listSettings, setSetting } from "../db/backup";
import { isTauriRuntime } from "../db/client";
import type { SqlDb } from "../db/profiles";
import { parseTimeToMinutes, formatMinutesToTime } from "../payroll/timecard";

export type OcrProvider = "gemini" | "openai";

export interface OcrSettings {
  provider: OcrProvider;
  apiKey: string;
  model: string;
  baseUrl: string;
}

export interface OcrPunchRow {
  workDate: string;
  timeIn: string;
  timeOut: string;
  warning: string | null;
}

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";

export async function loadOcrSettings(db: SqlDb): Promise<OcrSettings> {
  const rows = await listSettings(db);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const provider: OcrProvider =
    map.get("ocr_provider") === "openai" ? "openai" : "gemini";
  return {
    provider,
    apiKey: map.get("ocr_api_key") ?? "",
    model:
      map.get("ocr_model") ||
      (provider === "openai" ? DEFAULT_OPENAI_MODEL : DEFAULT_GEMINI_MODEL),
    baseUrl: map.get("ocr_base_url") ?? "",
  };
}

export interface SaveOcrSettingsInput {
  provider: OcrProvider;
  /** Leave undefined to preserve existing saved API key; pass "" to clear it. */
  apiKey?: string;
  model: string;
  baseUrl: string;
}

export async function saveOcrSettings(
  db: SqlDb,
  settings: SaveOcrSettingsInput
): Promise<void> {
  await setSetting(db, "ocr_provider", settings.provider);
  if (settings.apiKey !== undefined) {
    await setSetting(db, "ocr_api_key", settings.apiKey.trim());
  }
  await setSetting(
    db,
    "ocr_model",
    settings.model.trim() ||
      (settings.provider === "openai" ? DEFAULT_OPENAI_MODEL : DEFAULT_GEMINI_MODEL)
  );
  await setSetting(db, "ocr_base_url", settings.baseUrl.trim());
}

function normalizePunchTime(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const mins = parseTimeToMinutes(trimmed);
  return mins === null ? trimmed : formatMinutesToTime(mins);
}

function extractJsonArrayText(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  return candidate;
}

/**
 * Parses OCR JSON output (either an array or `{ "entries": [...] }`) and maps
 * day-of-month integers or ISO date strings onto the current pay period dates.
 */
export function parseOcrResponseJson(
  rawText: string,
  periodDates: string[]
): OcrPunchRow[] {
  const cleaned = extractJsonArrayText(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error("Could not parse OCR JSON response from vision model.");
  }

  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === "object" &&
        Array.isArray((parsed as { entries?: unknown[] }).entries)
      ? (parsed as { entries: unknown[] }).entries
      : parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as { days?: unknown[] }).days)
        ? (parsed as { days: unknown[] }).days
        : [];

  const dateByDay = new Map<number, string>();
  for (const iso of periodDates) {
    const dayNum = Number.parseInt(iso.slice(8, 10), 10);
    if (Number.isFinite(dayNum)) {
      dateByDay.set(dayNum, iso);
    }
  }
  const periodSet = new Set(periodDates);

  const out: OcrPunchRow[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;

    let workDate = "";
    if (typeof rec.date === "string" && periodSet.has(rec.date.trim())) {
      workDate = rec.date.trim();
    } else if (typeof rec.workDate === "string" && periodSet.has(rec.workDate.trim())) {
      workDate = rec.workDate.trim();
    } else if (typeof rec.day === "number" || typeof rec.day === "string") {
      const dayNum = Number.parseInt(String(rec.day), 10);
      const mapped = dateByDay.get(dayNum);
      if (mapped) workDate = mapped;
    }

    if (!workDate) continue;

    const timeIn = normalizePunchTime(rec.in ?? rec.timeIn ?? rec.time_in ?? "");
    const timeOut = normalizePunchTime(rec.out ?? rec.timeOut ?? rec.time_out ?? "");
    const warning =
      typeof rec.warning === "string" && rec.warning.trim()
        ? rec.warning.trim()
        : null;

    if (!timeIn && !timeOut && !warning) continue;
    out.push({ workDate, timeIn, timeOut, warning });
  }

  return out;
}

function parseDataUrl(dataUrl: string): { mime: string; base64: string } {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(dataUrl.trim());
  if (!match) {
    throw new Error("Invalid image data URL.");
  }
  return { mime: match[1], base64: match[2] };
}

function buildOcrPrompt(periodStart: string, periodEnd: string, periodDates: string[]): string {
  const daysList = periodDates
    .map((d) => Number.parseInt(d.slice(8, 10), 10))
    .join(", ");
  return [
    `You are reading a paper employee punch timecard photo (e.g. Pyramid timecard).`,
    `Extract ONLY the punches belonging to the pay period ${periodStart} through ${periodEnd} (day-of-month numbers: ${daysList}).`,
    `Look carefully at the IN and OUT columns (some cards put the final OUT in the rightmost OUT column).`,
    `Return strict JSON with this schema:`,
    `{"entries":[{"day":16,"in":"8:04 AM","out":"3:31 PM","warning":null}]}`,
    `Rules:`,
    `- Use 12-hour format like "8:04 AM" or "3:31 PM".`,
    `- If a day has no punches, omit it.`,
    `- If a punch is missing (e.g. IN without OUT) or smudged/double-stamped/unclear, set the missing value to "" and describe the issue briefly in "warning".`,
    `- Return JSON only.`,
  ].join("\n");
}

export async function recognizeTimecardImage(params: {
  imageDataUrl: string;
  periodStart: string;
  periodEnd: string;
  periodDates: string[];
  config: OcrSettings;
}): Promise<OcrPunchRow[]> {
  const { imageDataUrl, periodStart, periodEnd, periodDates, config } = params;
  if (!config.apiKey.trim()) {
    throw new Error(
      "AI OCR API Key is not configured. Open Settings → AI OCR & CPA Email to add your key."
    );
  }

  const prompt = buildOcrPrompt(periodStart, periodEnd, periodDates);
  const { mime, base64 } = parseDataUrl(imageDataUrl);

  if (isTauriRuntime()) {
    const rawText = await invoke<string>("run_timecard_ocr", {
      input: {
        provider: config.provider,
        apiKey: config.apiKey.trim(),
        model: config.model.trim(),
        baseUrl: config.baseUrl.trim(),
        prompt,
        imageMime: mime,
        imageBase64: base64,
      },
    });
    return parseOcrResponseJson(rawText, periodDates);
  }

  if (config.provider === "gemini") {
    const model = config.model.trim() || DEFAULT_GEMINI_MODEL;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(config.apiKey.trim())}`;

    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: mime, data: base64 } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      throw new Error(`Gemini OCR failed (${resp.status}): ${errText.slice(0, 240)}`);
    }

    const data = (await resp.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    if (!rawText) {
      throw new Error("Gemini returned an empty OCR response.");
    }
    return parseOcrResponseJson(rawText, periodDates);
  }

  // OpenAI-compatible vision chat completions
  const baseUrl = (config.baseUrl.trim() || "https://api.openai.com/v1").replace(
    /\/+$/,
    ""
  );
  const model = config.model.trim() || DEFAULT_OPENAI_MODEL;
  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: imageDataUrl } },
          ],
        },
      ],
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Vision OCR failed (${resp.status}): ${errText.slice(0, 240)}`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawText = data.choices?.[0]?.message?.content ?? "";
  if (!rawText) {
    throw new Error("Vision model returned an empty OCR response.");
  }
  return parseOcrResponseJson(rawText, periodDates);
}
