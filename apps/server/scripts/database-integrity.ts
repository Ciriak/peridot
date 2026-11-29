import { DatabaseSync } from "node:sqlite";

export type IntegrityCheck = "quick_check" | "integrity_check";

export interface DatabaseIntegrityResult {
  check: IntegrityCheck;
  messages: string[];
  ok: boolean;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function checkDatabaseIntegrity(
  databasePath: string,
  check: IntegrityCheck = "quick_check",
): DatabaseIntegrityResult {
  let database: DatabaseSync | null = null;
  try {
    database = new DatabaseSync(databasePath, { readOnly: true });
    const rows = database.prepare(`PRAGMA ${check}`).all();
    const messages = rows.map((row) => String(Object.values(row)[0]));
    return {
      check,
      messages,
      ok: messages.length === 1 && messages[0] === "ok",
    };
  } catch (error) {
    return {
      check,
      messages: [errorMessage(error)],
      ok: false,
    };
  } finally {
    database?.close();
  }
}

export function assertDatabaseIntegrity(
  databasePath: string,
  check: IntegrityCheck = "quick_check",
): void {
  const result = checkDatabaseIntegrity(databasePath, check);
  if (result.ok) return;
  throw new Error(
    `SQLite ${result.check} failed: ${result.messages.join("; ")}. ` +
      "Back up the database and run `pnpm db:recover` while the server is stopped.",
  );
}
