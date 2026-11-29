import assert from "node:assert/strict";
import test from "node:test";
import { serializeError, summarizeError } from "../src/error-format.js";

test("error summaries include codes and nested causes", () => {
  const error = new Error("The database could not be read.", {
    cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
      code: "ECONNREFUSED",
    }),
  });

  assert.equal(
    summarizeError(error),
    "Error: The database could not be read.; caused by Error: connect ECONNREFUSED 127.0.0.1:5432 (code ECONNREFUSED)",
  );
  const serialized = serializeError(error);
  assert.equal(serialized.type, "Error");
  assert.match(String(serialized.stack), /The database could not be read/);
  assert.deepEqual(
    (serialized.cause as Record<string, unknown>).code,
    "ECONNREFUSED",
  );
});

test("error summaries accept serialized Pino error records", () => {
  assert.equal(
    summarizeError({
      type: "PostgresError",
      message: "connection refused",
      code: "ECONNREFUSED",
    }),
    "PostgresError: connection refused (code ECONNREFUSED)",
  );
});
