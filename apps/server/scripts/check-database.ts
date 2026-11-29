import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkDatabaseIntegrity,
  type IntegrityCheck,
} from "./database-integrity.js";
import { databasePathFromUrl } from "./migrate-database.js";

async function main(): Promise<void> {
  const check: IntegrityCheck = process.argv.includes("--full")
    ? "integrity_check"
    : "quick_check";
  const databasePath = databasePathFromUrl(
    process.env.DATABASE_URL ?? "file:./peridot.db",
  );
  const result = checkDatabaseIntegrity(databasePath, check);
  if (result.ok) {
    console.log(`SQLite ${result.check} passed for ${databasePath}.`);
    return;
  }

  console.error(
    `SQLite ${result.check} failed for ${databasePath}:\n${result.messages.join("\n")}`,
  );
  console.error("Stop the server before running `pnpm db:recover --replace`.");
  process.exitCode = 1;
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
