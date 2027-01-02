import type { BankAccount, CheckRenderSnapshot, PayerProfile } from "./types";

export function formatPayerCityStateZip(
  profile: Pick<PayerProfile, "city" | "state" | "zip">
): string {
  return [
    profile.city.trim(),
    [profile.state.trim(), profile.zip.trim()].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");
}

export function buildCheckRenderSnapshot(params: {
  payer: PayerProfile;
  bank: BankAccount;
  payeeAddressLines?: string[];
}): string {
  const snapshot: CheckRenderSnapshot = {
    version: 1,
    payer: {
      type: params.payer.type,
      name: params.payer.name,
      ein: params.payer.ein || "",
      addressLine1: params.payer.address_line1,
      addressLine2: params.payer.address_line2,
      cityStateZip: formatPayerCityStateZip(params.payer),
      phone: params.payer.phone,
      voidAfterDays: params.payer.void_after_days ?? 0,
    },
    bank: {
      bankName: params.bank.bank_name,
      bankAddress: params.bank.bank_address,
      routingNumber: params.bank.routing_number,
      fractionalNumber: params.bank.fractional_number ?? "",
      accountNumber: params.bank.account_number,
    },
    payeeAddressLines:
      params.payeeAddressLines && params.payeeAddressLines.length > 0
        ? params.payeeAddressLines.slice(0, 3)
        : undefined,
  };
  return JSON.stringify(snapshot);
}

export function parseCheckRenderSnapshot(
  raw: string | null | undefined
): CheckRenderSnapshot | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CheckRenderSnapshot>;
    if (
      parsed &&
      parsed.version === 1 &&
      parsed.payer &&
      typeof parsed.payer.name === "string" &&
      parsed.bank &&
      typeof parsed.bank.bankName === "string" &&
      typeof parsed.bank.routingNumber === "string" &&
      typeof parsed.bank.accountNumber === "string"
    ) {
      return parsed as CheckRenderSnapshot;
    }
    return null;
  } catch {
    return null;
  }
}
