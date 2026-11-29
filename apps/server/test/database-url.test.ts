import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_POSTGRES_DATABASE,
  DEFAULT_POSTGRES_HOST,
  DEFAULT_POSTGRES_PASSWORD,
  DEFAULT_POSTGRES_PORT,
  DEFAULT_POSTGRES_USER,
  resolveDatabaseUrl,
} from "../src/database-url.js";

test("PostgreSQL URL uses the documented defaults", () => {
  const url = new URL(resolveDatabaseUrl({}));
  assert.equal(url.protocol, "postgresql:");
  assert.equal(url.hostname, DEFAULT_POSTGRES_HOST);
  assert.equal(url.port, String(DEFAULT_POSTGRES_PORT));
  assert.equal(url.username, DEFAULT_POSTGRES_USER);
  assert.equal(url.password, DEFAULT_POSTGRES_PASSWORD);
  assert.equal(url.pathname, `/${DEFAULT_POSTGRES_DATABASE}`);
});

test("PostgreSQL URL honors component configuration and encodes credentials", () => {
  const url = new URL(
    resolveDatabaseUrl({
      POSTGRES_HOST: "database.internal",
      POSTGRES_PORT: "6543",
      POSTGRES_DB: "music library",
      POSTGRES_USER: "peridot@example.com",
      POSTGRES_PASSWORD: "p@ss:/word",
    }),
  );
  assert.equal(url.hostname, "database.internal");
  assert.equal(url.port, "6543");
  assert.equal(decodeURIComponent(url.username), "peridot@example.com");
  assert.equal(decodeURIComponent(url.password), "p@ss:/word");
  assert.equal(url.pathname, "/music%20library");
});

test("DATABASE_URL takes precedence over component configuration", () => {
  const explicit = "postgresql://owner:secret@db.example.com:5432/library";
  assert.equal(
    resolveDatabaseUrl({
      DATABASE_URL: explicit,
      POSTGRES_HOST: "ignored",
      POSTGRES_DB: "ignored",
    }),
    explicit,
  );
});

test("PostgreSQL URL rejects invalid schemes and ports", () => {
  assert.throws(
    () => resolveDatabaseUrl({ DATABASE_URL: "file:peridot.db" }),
    /postgres:\/\/ or postgresql:\/\//,
  );
  assert.throws(
    () => resolveDatabaseUrl({ POSTGRES_PORT: "not-a-port" }),
    /POSTGRES_PORT must be an integer/,
  );
});
