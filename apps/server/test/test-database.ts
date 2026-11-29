import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { resolveDatabaseUrl } from "../src/database-url.js";

function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function adminUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  url.pathname = "/postgres";
  return url.toString();
}

function databaseUrl(baseUrl: string, name: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

async function withClient<T>(
  connectionString: string,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export function testDatabaseBaseUrl(): string {
  return process.env.PERIDOT_TEST_DATABASE_URL?.trim() || resolveDatabaseUrl();
}

export async function createEmptyDatabase(name: string): Promise<string> {
  const baseUrl = testDatabaseBaseUrl();
  await withClient(adminUrl(baseUrl), async (client) => {
    await client.query(
      `CREATE DATABASE ${quoteIdentifier(name)} TEMPLATE template0`,
    );
  });
  return databaseUrl(baseUrl, name);
}

export async function createDatabaseFromTemplate(
  templateUrl: string,
  prefix = "peridot_test",
): Promise<{ name: string; url: string }> {
  const name = `${prefix}_${randomUUID().replaceAll("-", "")}`;
  const templateName = decodeURIComponent(
    new URL(templateUrl).pathname.slice(1),
  );
  await withClient(adminUrl(templateUrl), async (client) => {
    await client.query(
      `CREATE DATABASE ${quoteIdentifier(name)} TEMPLATE ${quoteIdentifier(templateName)}`,
    );
  });
  return { name, url: databaseUrl(templateUrl, name) };
}

export async function dropTestDatabase(name: string): Promise<void> {
  await withClient(adminUrl(testDatabaseBaseUrl()), async (client) => {
    await client.query(
      `DROP DATABASE IF EXISTS ${quoteIdentifier(name)} WITH (FORCE)`,
    );
  });
}
