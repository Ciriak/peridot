import assert from "node:assert/strict";
import test from "node:test";
import {
  databaseCorruptionFromLog,
  isDatabaseCorruption,
} from "../src/database-errors.js";

test("database corruption is detected through nested Prisma causes", () => {
  const malformed = Object.assign(
    new Error("database disk image is malformed"),
    {
      code: "SQLITE_CORRUPT",
    },
  );
  const queryError = new Error("Failed to execute SQLite query", {
    cause: malformed,
  });
  assert.equal(isDatabaseCorruption(queryError), true);
});

test("database corruption recognizes SQLite and checklist diagnostics", () => {
  assert.equal(
    isDatabaseCorruption({
      code: 11,
      message: "unable to query",
    }),
    true,
  );
  assert.equal(
    isDatabaseCorruption(
      new Error("*** in database main ***\nTree 3 page 4 corrupted"),
    ),
    false,
  );
  assert.equal(
    isDatabaseCorruption(
      new Error("wrong # of entries in index CatalogAlbum_title"),
    ),
    true,
  );
  assert.equal(isDatabaseCorruption(new Error("database is locked")), false);
});

test("task logs containing corruption diagnostics trigger the fatal signal", () => {
  assert.equal(
    databaseCorruptionFromLog(
      "Task failed: Library catalog projection. SqlQueryError: database disk image is malformed",
    ) instanceof Error,
    true,
  );
  assert.equal(
    databaseCorruptionFromLog(
      "Task failed: Library catalog projection. Timeout",
    ),
    null,
  );
});
