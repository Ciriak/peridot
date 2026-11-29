import { access, chmod, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  assertDatabaseIntegrity,
  checkDatabaseIntegrity,
} from "./database-integrity.js";
import { databasePathFromUrl } from "./migrate-database.js";

const SIDECAR_SUFFIXES = ["-journal", "-shm", "-wal"] as const;

type SchemaObjectType = "table" | "index" | "trigger" | "view";

interface SchemaObject {
  name: string;
  sql: string;
  tblName: string;
  type: SchemaObjectType;
}

interface ColumnInfo {
  hidden: number;
  name: string;
}

export interface RecoverDatabaseOptions {
  databaseUrl?: string;
  outputPath?: string;
  replace?: boolean;
  now?: Date;
  info?: (message: string) => void;
}

export interface RecoverDatabaseResult {
  backupPaths: string[];
  databasePath: string;
  outputPath: string | null;
  status: "healthy" | "recovered";
  tableRows: Record<string, number>;
}

function backupTimestamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, "").replace(".", "");
}

function recoveredFileName(
  databasePath: string,
  timestamp: string,
  partial: boolean,
): string {
  const extension = path.extname(databasePath);
  const stem = path.basename(databasePath, extension);
  const suffix = partial ? "partial" : "recovered";
  return path.join(
    path.dirname(databasePath),
    `${partial ? "." : ""}${stem}-${timestamp}-${suffix}${extension}`,
  );
}

function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function schemaObjects(
  database: DatabaseSync,
  type: SchemaObjectType,
): SchemaObject[] {
  return database
    .prepare(
      `
        SELECT type, name, tbl_name AS tblName, sql
        FROM sqlite_schema
        WHERE type = ? AND sql IS NOT NULL
        ORDER BY name
      `,
    )
    .all(type) as unknown as SchemaObject[];
}

function copySchemaObjects(
  target: DatabaseSync,
  rows: readonly SchemaObject[],
): void {
  for (const row of rows) target.exec(row.sql);
}

function insertableColumns(source: DatabaseSync, tableName: string): string[] {
  const rows = source
    .prepare(
      `
        SELECT name, hidden
        FROM pragma_table_xinfo(?)
        ORDER BY cid
      `,
    )
    .all(tableName) as unknown as ColumnInfo[];
  return rows.filter((row) => row.hidden === 0).map((row) => row.name);
}

function copyTableRows(
  source: DatabaseSync,
  target: DatabaseSync,
  tableName: string,
): number {
  const columns = insertableColumns(source, tableName);
  if (!columns.length) return 0;

  const table = quoteIdentifier(tableName);
  const columnList = columns.map(quoteIdentifier).join(", ");
  const placeholders = columns.map(() => "?").join(", ");
  const select = source.prepare(`SELECT ${columnList} FROM ${table}`);
  const insert = target.prepare(
    `INSERT INTO ${table} (${columnList}) VALUES (${placeholders})`,
  );
  let count = 0;
  for (const row of select.iterate()) {
    insert.run(...columns.map((column) => row[column] ?? null));
    count += 1;
  }
  return count;
}

function pragmaInteger(database: DatabaseSync, name: string): number {
  const row = database.prepare(`PRAGMA ${name}`).get();
  const value = row ? Number(Object.values(row)[0]) : 0;
  return Number.isInteger(value) ? value : 0;
}

function buildRecoveredDatabase(
  sourcePath: string,
  targetPath: string,
  info: (message: string) => void,
): Record<string, number> {
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  const target = new DatabaseSync(targetPath);
  const counts: Record<string, number> = {};
  let transactionOpen = false;

  try {
    source.exec("PRAGMA query_only = ON; BEGIN");
    const tables = schemaObjects(source, "table").filter(
      (row) => !row.name.startsWith("sqlite_"),
    );
    const indexes = schemaObjects(source, "index");
    const views = schemaObjects(source, "view");
    const triggers = schemaObjects(source, "trigger");

    target.exec("PRAGMA foreign_keys = OFF");
    target.exec("BEGIN");
    transactionOpen = true;
    copySchemaObjects(target, tables);
    for (const table of tables) {
      counts[table.name] = copyTableRows(source, target, table.name);
    }
    copySchemaObjects(target, indexes);
    copySchemaObjects(target, views);
    copySchemaObjects(target, triggers);
    target.exec(
      `PRAGMA user_version = ${pragmaInteger(source, "user_version")}`,
    );
    target.exec(
      `PRAGMA application_id = ${pragmaInteger(source, "application_id")}`,
    );
    target.exec("COMMIT");
    transactionOpen = false;
    source.exec("COMMIT");
    info(
      `Copied ${Object.values(counts).reduce((sum, count) => sum + count, 0)} rows from ${tables.length} tables.`,
    );
    return counts;
  } catch (error) {
    if (transactionOpen) {
      try {
        target.exec("ROLLBACK");
      } catch {
        // Preserve the recovery error that caused the rollback.
      }
    }
    try {
      source.exec("COMMIT");
    } catch {
      // Preserve the recovery error that caused the rollback.
    }
    throw error;
  } finally {
    target.close();
    source.close();
  }
}

async function moveFiles(
  moves: readonly { from: string; to: string }[],
): Promise<void> {
  const completed: (typeof moves)[number][] = [];
  try {
    for (const move of moves) {
      await rename(move.from, move.to);
      completed.push(move);
    }
  } catch (error) {
    for (const move of completed.reverse()) {
      await rename(move.to, move.from).catch(() => undefined);
    }
    throw error;
  }
}

async function archiveAndReplace(
  databasePath: string,
  recoveredPath: string,
  timestamp: string,
): Promise<string[]> {
  const backupDirectory = path.join(path.dirname(databasePath), "backups");
  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  await chmod(backupDirectory, 0o700).catch(() => undefined);

  const moves: { from: string; to: string }[] = [];
  const extension = path.extname(databasePath);
  const stem = path.basename(databasePath, extension);
  const primaryBackup = path.join(
    backupDirectory,
    `${stem}.corrupt-${timestamp}${extension}`,
  );
  for (const suffix of SIDECAR_SUFFIXES) {
    const source = `${databasePath}${suffix}`;
    if (
      await access(source)
        .then(() => true)
        .catch(() => false)
    ) {
      moves.push({
        from: source,
        to: `${primaryBackup}${suffix}`,
      });
    }
  }
  moves.push({ from: databasePath, to: primaryBackup });

  await moveFiles(moves);
  try {
    await rename(recoveredPath, databasePath);
  } catch (error) {
    await moveFiles(
      moves
        .slice()
        .reverse()
        .map((move) => ({ from: move.to, to: move.from })),
    ).catch(() => undefined);
    throw error;
  }

  return moves.map((move) => move.to);
}

export async function recoverDatabase({
  databaseUrl = process.env.DATABASE_URL ?? "file:./peridot.db",
  outputPath,
  replace = false,
  now = new Date(),
  info = console.log,
}: RecoverDatabaseOptions = {}): Promise<RecoverDatabaseResult> {
  const databasePath = databasePathFromUrl(databaseUrl);
  const integrity = checkDatabaseIntegrity(databasePath);
  if (integrity.ok) {
    info(`SQLite quick_check passed for ${databasePath}.`);
    return {
      backupPaths: [],
      databasePath,
      outputPath: null,
      status: "healthy",
      tableRows: {},
    };
  }

  info(`SQLite quick_check failed: ${integrity.messages.join("; ")}`);
  const timestamp = backupTimestamp(now);
  const targetPath =
    outputPath ?? recoveredFileName(databasePath, timestamp, replace);
  if (path.resolve(targetPath) === path.resolve(databasePath)) {
    throw new Error("The recovered database must use a different output path.");
  }
  if (
    await access(targetPath)
      .then(() => true)
      .catch(() => false)
  ) {
    throw new Error(`Recovery output already exists: ${targetPath}`);
  }
  await mkdir(path.dirname(targetPath), { recursive: true });

  let tableRows: Record<string, number>;
  try {
    tableRows = buildRecoveredDatabase(databasePath, targetPath, info);
    assertDatabaseIntegrity(targetPath, "integrity_check");
  } catch (error) {
    await rm(targetPath, { force: true });
    throw error;
  }
  await chmod(targetPath, 0o600).catch(() => undefined);
  info(
    `Recovered database passed a full SQLite integrity check: ${targetPath}`,
  );

  if (!replace) {
    return {
      backupPaths: [],
      databasePath,
      outputPath: targetPath,
      status: "recovered",
      tableRows,
    };
  }

  const backupPaths = await archiveAndReplace(
    databasePath,
    targetPath,
    timestamp,
  );
  info(`Replaced the malformed database with the verified recovery.`);
  info(`Preserved the original database and sidecars in ${backupPaths[0]}`);
  return {
    backupPaths,
    databasePath,
    outputPath: databasePath,
    status: "recovered",
    tableRows,
  };
}

function argumentValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${name} requires a path`);
  }
  return value;
}

async function main(): Promise<void> {
  const result = await recoverDatabase({
    ...(argumentValue("--output")
      ? { outputPath: path.resolve(argumentValue("--output")!) }
      : {}),
    replace: process.argv.includes("--replace"),
  });
  if (result.status === "healthy") return;
  console.log(
    JSON.stringify(
      {
        backupPaths: result.backupPaths,
        databasePath: result.databasePath,
        outputPath: result.outputPath,
        tableRows: result.tableRows,
      },
      null,
      2,
    ),
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
