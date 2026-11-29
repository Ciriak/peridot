export const DEFAULT_POSTGRES_DATABASE = "peridotdb";
export const DEFAULT_POSTGRES_HOST = "127.0.0.1";
export const DEFAULT_POSTGRES_PASSWORD = "peridotpassword";
export const DEFAULT_POSTGRES_PORT = 5432;
export const DEFAULT_POSTGRES_USER = "peridot";

function configuredValue(
  environment: NodeJS.ProcessEnv,
  name: string,
  fallback: string,
): string {
  return environment[name]?.trim() || fallback;
}

export function assertPostgresUrl(databaseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL URL");
  }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
    throw new Error("DATABASE_URL must use postgres:// or postgresql://");
  }
  if (!parsed.hostname || !parsed.pathname.slice(1)) {
    throw new Error("DATABASE_URL must include a host and database name");
  }
  return databaseUrl;
}

export function resolveDatabaseUrl(
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const explicit = environment.DATABASE_URL?.trim();
  if (explicit) return assertPostgresUrl(explicit);

  const host = configuredValue(
    environment,
    "POSTGRES_HOST",
    DEFAULT_POSTGRES_HOST,
  );
  const portText = configuredValue(
    environment,
    "POSTGRES_PORT",
    String(DEFAULT_POSTGRES_PORT),
  );
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("POSTGRES_PORT must be an integer between 1 and 65535");
  }

  const database = configuredValue(
    environment,
    "POSTGRES_DB",
    DEFAULT_POSTGRES_DATABASE,
  );
  const user = configuredValue(
    environment,
    "POSTGRES_USER",
    DEFAULT_POSTGRES_USER,
  );
  const password = configuredValue(
    environment,
    "POSTGRES_PASSWORD",
    DEFAULT_POSTGRES_PASSWORD,
  );
  const databaseUrl = new URL("postgresql://localhost");
  databaseUrl.hostname = host;
  databaseUrl.port = String(port);
  databaseUrl.username = user;
  databaseUrl.password = password;
  databaseUrl.pathname = `/${database}`;
  return assertPostgresUrl(databaseUrl.toString());
}
