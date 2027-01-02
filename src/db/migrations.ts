export interface MigrationEntry {
  version: number;
  fileName: string;
  sql: string;
}

const rawMigrationModules = import.meta.glob<string>(
  "../../src-tauri/migrations/*.sql",
  {
    query: "?raw",
    import: "default",
    eager: true,
  }
);

function parseMigrationVersion(fileName: string): number {
  const match = /^(\d+)_/.exec(fileName);
  if (!match) {
    throw new Error(`Invalid migration filename (expected NNNN_name.sql): ${fileName}`);
  }
  const version = Number.parseInt(match[1], 10);
  if (!Number.isInteger(version) || version <= 0) {
    throw new Error(`Invalid migration version in filename: ${fileName}`);
  }
  return version;
}

export const MIGRATIONS: ReadonlyArray<MigrationEntry> = Object.entries(rawMigrationModules)
  .map(([path, sql]) => {
    const fileName = path.split("/").pop() ?? path;
    return {
      version: parseMigrationVersion(fileName),
      fileName,
      sql,
    };
  })
  .sort((a, b) => a.version - b.version);

export const LATEST_MIGRATION_VERSION: number =
  MIGRATIONS.length > 0 ? MIGRATIONS[MIGRATIONS.length - 1].version : 0;

export const ALL_MIGRATIONS_SQL: string = MIGRATIONS.map((m) => m.sql).join("\n");
