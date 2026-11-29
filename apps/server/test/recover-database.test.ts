import assert from "node:assert/strict";
import { closeSync, openSync, writeSync } from "node:fs";
import { copyFile, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { checkDatabaseIntegrity } from "../scripts/database-integrity.js";
import { recoverDatabase } from "../scripts/recover-database.js";

function databaseUrl(databasePath: string): string {
  return `file:${path.resolve(databasePath).replaceAll("\\", "/")}`;
}

function createDatabaseWithMalformedIndex(
  databasePath: string,
  rowCount: number,
): void {
  const database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA page_size = 4096;
    PRAGMA journal_mode = DELETE;
    CREATE TABLE Sample (
      id INTEGER PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE INDEX Sample_value ON Sample(value);
    BEGIN;
  `);
  const insert = database.prepare("INSERT INTO Sample(value) VALUES (?)");
  for (let index = 0; index < rowCount; index += 1) {
    insert.run(`value-${String(index).padStart(6, "0")}-${"x".repeat(100)}`);
  }
  database.exec("COMMIT");
  const rootPage = (
    database
      .prepare("SELECT rootpage FROM sqlite_schema WHERE name = ?")
      .get("Sample_value") as { rootpage: number }
  ).rootpage;
  database.close();

  const file = openSync(databasePath, "r+");
  try {
    writeSync(file, Buffer.alloc(4096, 0x41), 0, 4096, rootPage * 4096);
  } finally {
    closeSync(file);
  }
}

test("recovery rebuilds a malformed index without losing table rows", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "peridot-recovery-"));
  const databasePath = path.join(root, "peridot.db");
  try {
    createDatabaseWithMalformedIndex(databasePath, 20_000);
    const before = checkDatabaseIntegrity(databasePath);
    assert.equal(before.ok, false);
    assert.match(before.messages.join("\n"), /malformed|wrong # of entries/);

    const result = await recoverDatabase({
      databaseUrl: databaseUrl(databasePath),
      now: new Date("2026-11-29T12:00:00.000Z"),
      info: () => undefined,
    });

    assert.equal(result.status, "recovered");
    assert.equal(result.tableRows.Sample, 20_000);
    assert.ok(result.outputPath);
    assert.equal(
      checkDatabaseIntegrity(result.outputPath, "integrity_check").ok,
      true,
    );
    const recovered = new DatabaseSync(result.outputPath, { readOnly: true });
    try {
      const count = recovered
        .prepare("SELECT count(*) AS count FROM Sample")
        .get() as { count: number };
      const indexed = recovered
        .prepare("SELECT count(*) AS count FROM Sample WHERE value >= ?")
        .get("value-010000") as { count: number };
      assert.equal(count.count, 20_000);
      assert.equal(indexed.count, 10_000);
    } finally {
      recovered.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("replacement preserves the malformed database before installing recovery", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "peridot-recovery-"));
  const databasePath = path.join(root, "peridot.db");
  try {
    createDatabaseWithMalformedIndex(databasePath, 2_000);

    const result = await recoverDatabase({
      databaseUrl: databaseUrl(databasePath),
      now: new Date("2026-11-29T12:00:00.000Z"),
      replace: true,
      info: () => undefined,
    });

    assert.equal(result.status, "recovered");
    assert.equal(result.outputPath, databasePath);
    assert.equal(result.backupPaths.length, 1);
    assert.equal(checkDatabaseIntegrity(databasePath).ok, true);
    assert.ok((await stat(result.backupPaths[0]!)).size > 0);

    const recovered = new DatabaseSync(databasePath, { readOnly: true });
    try {
      const count = recovered
        .prepare("SELECT count(*) AS count FROM Sample")
        .get() as { count: number };
      assert.equal(count.count, 2_000);
    } finally {
      recovered.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("healthy databases are not rewritten", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "peridot-recovery-"));
  const databasePath = path.join(root, "peridot.db");
  try {
    const database = new DatabaseSync(databasePath);
    database.exec("CREATE TABLE Sample (value TEXT)");
    database.close();

    const result = await recoverDatabase({
      databaseUrl: databaseUrl(databasePath),
      replace: true,
      info: () => undefined,
    });

    assert.equal(result.status, "healthy");
    assert.equal(result.outputPath, null);
    assert.deepEqual(result.backupPaths, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recovery recreates the application schema around readable tables", async () => {
  const template = process.env.PERIDOT_TEST_DB_TEMPLATE;
  assert.ok(template);
  const root = await mkdtemp(path.join(tmpdir(), "peridot-recovery-"));
  const databasePath = path.join(root, "peridot.db");
  try {
    await copyFile(template, databasePath);
    const corrupt = new DatabaseSync(databasePath);
    corrupt
      .prepare(
        `
          INSERT INTO "LibrarySource" ("id", "kind", "path", "updatedAt")
          VALUES (?, ?, ?, ?)
        `,
      )
      .run("recovered-source", "path", "C:/Music", "2026-11-29T12:00:00.000Z");
    const rootPage = (
      corrupt
        .prepare(
          `
            SELECT rootpage
            FROM sqlite_schema
            WHERE type = 'index'
              AND tbl_name = 'LibrarySource'
              AND sql IS NOT NULL
            ORDER BY name
            LIMIT 1
          `,
        )
        .get() as { rootpage: number }
    ).rootpage;
    corrupt.close();

    const file = openSync(databasePath, "r+");
    try {
      writeSync(file, Buffer.alloc(4096, 0x41), 0, 4096, rootPage * 4096);
    } finally {
      closeSync(file);
    }
    assert.equal(checkDatabaseIntegrity(databasePath).ok, false);

    const result = await recoverDatabase({
      databaseUrl: databaseUrl(databasePath),
      now: new Date("2026-11-29T12:00:00.000Z"),
      info: () => undefined,
    });
    assert.equal(result.status, "recovered");
    assert.ok(result.outputPath);

    const recovered = new DatabaseSync(result.outputPath, { readOnly: true });
    try {
      const source = recovered
        .prepare('SELECT "path" FROM "LibrarySource" WHERE "id" = ?')
        .get("recovered-source") as { path?: string } | undefined;
      assert.equal(source?.path, "C:/Music");
    } finally {
      recovered.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
