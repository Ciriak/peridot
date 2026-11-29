import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkpointDatabase,
  configureDatabase,
  createDatabase,
} from "../src/database.js";

function databaseUrl(databasePath: string): string {
  return `file:${path.resolve(databasePath).replaceAll("\\", "/")}`;
}

test("SQLite uses durable WAL settings and checkpoints on shutdown", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "peridot-database-"));
  const databasePath = path.join(root, "peridot.db");
  const database = createDatabase(databaseUrl(databasePath));
  try {
    await configureDatabase(database);
    const value = (rows: unknown, column: string): number => {
      const row = Array.isArray(rows) ? rows[0] : rows;
      return Number((row as Record<string, unknown>)[column]);
    };

    assert.equal(
      value(
        await database.query(
          database.raw.sql`PRAGMA busy_timeout`
            .returnsRow({ timeout: "sqlite/integer@1" })
            .build(),
        ),
        "timeout",
      ),
      15_000,
    );
    assert.equal(
      value(
        await database.query(
          database.raw.sql`PRAGMA synchronous`
            .returnsRow({ synchronous: "sqlite/integer@1" })
            .build(),
        ),
        "synchronous",
      ),
      2,
    );
    assert.equal(
      value(
        await database.query(
          database.raw.sql`PRAGMA checkpoint_fullfsync`
            .returnsRow({ checkpoint_fullfsync: "sqlite/integer@1" })
            .build(),
        ),
        "checkpoint_fullfsync",
      ),
      1,
    );
    assert.equal(
      value(
        await database.query(
          database.raw.sql`PRAGMA wal_autocheckpoint`
            .returnsRow({ wal_autocheckpoint: "sqlite/integer@1" })
            .build(),
        ),
        "wal_autocheckpoint",
      ),
      1_000,
    );
    assert.equal(
      value(
        await database.query(
          database.raw.sql`PRAGMA cell_size_check`
            .returnsRow({ cell_size_check: "sqlite/integer@1" })
            .build(),
        ),
        "cell_size_check",
      ),
      1,
    );

    await database.execute(
      database.raw.sql`CREATE TABLE Sample (value TEXT NOT NULL)`
        .affectedCount()
        .build(),
    );
    await database.transaction(async (transaction) => {
      for (let index = 0; index < 1_000; index += 1) {
        await transaction.execute(
          transaction.raw
            .sql`INSERT INTO Sample (value) VALUES (${`value-${index}`})`
            .affectedCount()
            .build(),
        );
      }
    });
    assert.ok((await stat(`${databasePath}-wal`)).size > 0);

    await checkpointDatabase(database);
    assert.equal((await stat(`${databasePath}-wal`)).size, 0);
  } finally {
    await database.close();
    await rm(root, { recursive: true, force: true });
  }
});
