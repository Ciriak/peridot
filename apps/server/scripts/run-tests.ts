import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import {
  createEmptyDatabase,
  dropTestDatabase,
} from "../test/test-database.js";
import { runPendingMigrations } from "./migrate-database.js";

const templateName = `peridot_test_template_${randomUUID().replaceAll("-", "")}`;
let databaseUrl: string | null = null;
try {
  databaseUrl = await createEmptyDatabase(templateName);
  await runPendingMigrations({
    databaseUrl,
    info: () => undefined,
  });

  const testDirectory = path.resolve(process.cwd(), "test");
  const requestedFiles = new Set(
    (process.env.PERIDOT_TEST_FILES ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const testFiles = (await readdir(testDirectory))
    .filter(
      (entry) =>
        entry.endsWith(".test.ts") &&
        (!requestedFiles.size || requestedFiles.has(entry)),
    )
    .sort()
    .map((entry) => path.join(testDirectory, entry));

  const child = spawn(
    process.execPath,
    ["--import", "tsx", "--test", ...process.argv.slice(2), ...testFiles],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PERIDOT_TEST_DB_TEMPLATE_URL: databaseUrl,
      },
      stdio: "inherit",
    },
  );
  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  if (exitCode !== 0) process.exitCode = exitCode ?? 1;
} finally {
  if (databaseUrl) await dropTestDatabase(templateName);
}

process.exit(process.exitCode ?? 0);
