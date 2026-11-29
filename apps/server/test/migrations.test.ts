import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client } from "pg";
import { runPendingMigrations } from "../scripts/migrate-database.js";
import { createEmptyDatabase, dropTestDatabase } from "./test-database.js";

async function runMigrationEntry(
  dataDirectory: string,
): Promise<{ code: number | null; stderr: string; stdout: string }> {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "scripts/migrate-database-entry.ts"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: "postgresql://peridot:secret@127.0.0.1:1/peridotdb",
        PERIDOT_DATA_DIR: dataDirectory,
        SENTRY_DSN: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (value: string) => {
    stdout += value;
  });
  child.stderr.on("data", (value: string) => {
    stderr += value;
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  return { code, stderr, stdout };
}

test("PostgreSQL applies the baseline once and is then idempotent", async () => {
  const name = `peridot_migration_${Date.now()}`;
  const databaseUrl = await createEmptyDatabase(name);
  try {
    const migrationDirectories = (
      await readdir(path.resolve("migrations", "app"), {
        withFileTypes: true,
      })
    ).filter((entry) => entry.isDirectory() && entry.name !== "refs");
    const first = await runPendingMigrations({
      databaseUrl,
      info: () => undefined,
    });
    assert.equal(first.pendingCount, migrationDirectories.length);
    const contract = JSON.parse(
      await readFile(path.resolve("src", "prisma", "contract.json"), "utf8"),
    ) as { storage: { storageHash: string } };

    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      const userTable = await client.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = 'User'`,
      );
      assert.equal(userTable.rows[0]?.table_name, "User");
      const scanWorkerColumn = await client.query<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'ServerSetting'
           AND column_name = 'scanWorkerCount'`,
      );
      assert.equal(scanWorkerColumn.rows[0]?.column_name, "scanWorkerCount");
      const passwordResetTable = await client.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name = 'PasswordResetToken'`,
      );
      assert.equal(
        passwordResetTable.rows[0]?.table_name,
        "PasswordResetToken",
      );
      const marker = await client.query<{ core_hash: string }>(
        `SELECT core_hash FROM prisma_contract.marker`,
      );
      assert.equal(marker.rows[0]?.core_hash, contract.storage.storageHash);
    } finally {
      await client.end();
    }

    const second = await runPendingMigrations({
      databaseUrl,
      info: () => undefined,
    });
    assert.equal(second.pendingCount, 0);
  } finally {
    await dropTestDatabase(name);
  }
});

test("migration entrypoint logs connection failures with structured details", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "peridot-migrations-"));
  try {
    const result = await runMigrationEntry(root);
    assert.notEqual(result.code, 0);
    assert.match(result.stdout, /Checking for pending database migrations/);

    const logPath = path.join(root, "peridot.log");
    const records = (await readFile(logPath, "utf8"))
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const record = records.at(-1);
    assert.equal(record?.component, "database");
    assert.equal(record?.operation, "migration");
    assert.match(String(record?.msg), /Database migration failed/);
    assert.equal(typeof record?.error, "object");
    assert.deepEqual(record?.sentry, {
      enabled: false,
      eventId: null,
      flushRequested: false,
      flushed: null,
    });
    assert.match(result.stderr, /"component":"database"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
