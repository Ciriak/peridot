import path from "node:path";
import sqlite, { type SqliteClient } from "@prisma/orm-sqlite/runtime";
import { contractFromJson } from "@prisma/orm-sqlite/static";
import type { Contract } from "./prisma/contract.js";
import contractJson from "./prisma/contract.json" with { type: "json" };

export type Database = SqliteClient<Contract>;

const contract = contractFromJson<Contract>(contractJson);

export function sqliteFilePath(databaseUrl: string): string {
  if (!databaseUrl.startsWith("file:")) {
    throw new Error("DATABASE_URL must be a file: URL for SQLite");
  }
  const value = decodeURIComponent(databaseUrl.slice("file:".length));
  if (!value) {
    throw new Error("DATABASE_URL must include a SQLite file path");
  }
  return path.resolve(value);
}

export function createDatabase(databaseUrl: string): Database {
  return sqlite({ contract, path: sqliteFilePath(databaseUrl) });
}

export async function configureDatabase(database: Database): Promise<void> {
  await database.query(
    database.raw.sql`PRAGMA busy_timeout = 15000`
      .returnsRow({ timeout: "sqlite/integer@1" })
      .build(),
  );
  await database.query(
    database.raw.sql`PRAGMA journal_mode = WAL`
      .returnsRow({ journal_mode: "sqlite/text@1" })
      .build(),
  );
  await database.execute(
    database.raw.sql`PRAGMA synchronous = FULL`.affectedCount().build(),
  );
  await database.execute(
    database.raw.sql`PRAGMA checkpoint_fullfsync = ON`.affectedCount().build(),
  );
  await database.query(
    database.raw.sql`PRAGMA wal_autocheckpoint = 1000`
      .returnsRow({ wal_autocheckpoint: "sqlite/integer@1" })
      .build(),
  );
  await database.query(
    database.raw.sql`PRAGMA journal_size_limit = 67108864`
      .returnsRow({ journal_size_limit: "sqlite/integer@1" })
      .build(),
  );
  await database.query(
    database.raw.sql`PRAGMA cell_size_check = ON`
      .returnsRow({ cell_size_check: "sqlite/integer@1" })
      .build(),
  );
}

export async function checkpointDatabase(database: Database): Promise<void> {
  await database.query(
    database.raw.sql`PRAGMA busy_timeout = 15000`
      .returnsRow({ timeout: "sqlite/integer@1" })
      .build(),
  );
  await database.query(
    database.raw.sql`PRAGMA wal_checkpoint(TRUNCATE)`
      .returnsRow({
        busy: "sqlite/integer@1",
        log: "sqlite/integer@1",
        checkpointed: "sqlite/integer@1",
      })
      .build(),
  );
}
