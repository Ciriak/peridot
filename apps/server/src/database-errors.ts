const CORRUPTION_CODES = new Set(["SQLITE_CORRUPT", "SQLITE_NOTADB", 11, 26]);

const CORRUPTION_MESSAGES = [
  /database disk image is malformed/iu,
  /database corruption/iu,
  /file is not a database/iu,
  /btreeinitpage\(\) returns error/iu,
  /wrong # of entries in index/iu,
];

function visitError(
  error: unknown,
  depth: number,
  seen: Set<unknown>,
): boolean {
  if (depth > 5 || error === null || error === undefined) return false;
  if (seen.has(error)) return false;
  if (typeof error === "object") seen.add(error);

  if (error instanceof Error) {
    const code = (error as Error & { code?: unknown }).code;
    if (
      (typeof code === "string" || typeof code === "number") &&
      CORRUPTION_CODES.has(code)
    ) {
      return true;
    }
    if (CORRUPTION_MESSAGES.some((pattern) => pattern.test(error.message))) {
      return true;
    }
    if (
      "cause" in error &&
      visitError((error as Error & { cause?: unknown }).cause, depth + 1, seen)
    ) {
      return true;
    }
    if (
      error instanceof AggregateError &&
      error.errors.some((cause) => visitError(cause, depth + 1, seen))
    ) {
      return true;
    }
    return false;
  }

  if (typeof error === "object") {
    const record = error as Record<string, unknown>;
    const code = record.code;
    if (
      (typeof code === "string" || typeof code === "number") &&
      CORRUPTION_CODES.has(code)
    ) {
      return true;
    }
    const message = record.message;
    if (
      typeof message === "string" &&
      CORRUPTION_MESSAGES.some((pattern) => pattern.test(message))
    ) {
      return true;
    }
    return visitError(record.cause, depth + 1, seen);
  }

  return CORRUPTION_MESSAGES.some((pattern) => pattern.test(String(error)));
}

export function isDatabaseCorruption(error: unknown): boolean {
  return visitError(error, 0, new Set());
}

export function databaseCorruptionFromLog(message: string): Error | null {
  return CORRUPTION_MESSAGES.some((pattern) => pattern.test(message))
    ? new Error(message)
    : null;
}
