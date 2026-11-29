import "../src/instrument.js";
import { resolveDataDirectory } from "../src/config.js";
import { reportFatalFailure } from "../src/failure-reporting.js";
import { serverLogFilePath } from "../src/server-log.js";
import { runPendingMigrations } from "./migrate-database.js";

async function main(): Promise<void> {
  const advanceRefIndex = process.argv.indexOf("--advance-ref");
  const advanceRef =
    advanceRefIndex >= 0 ? process.argv[advanceRefIndex + 1] : undefined;
  if (advanceRefIndex >= 0 && !advanceRef) {
    throw new Error("--advance-ref requires a ref name");
  }

  console.log("Checking for pending database migrations.");
  await runPendingMigrations({
    ...(advanceRef ? { advanceRef } : {}),
  });
}

main().catch(async (error: unknown) => {
  await reportFatalFailure(error, {
    message: "Database migration failed.",
    component: "database",
    operation: "migration",
    logFilePath: serverLogFilePath(resolveDataDirectory()),
    fields: { migrateDev: process.argv.includes("--advance-ref") },
  });
  process.exitCode = 1;
});
