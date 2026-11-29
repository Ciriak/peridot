import { resolveDatabaseUrl } from "../src/database-url.js";
import {
  assertPrismaSuccess,
  parsePrismaResult,
  runPrismaCommand,
} from "./prisma-cli.js";

interface MigrationStatus {
  migrations: Array<{ status?: string | null }>;
}

interface MigrationStatusResult {
  spaces: MigrationStatus[];
}

export interface MigrationRunResult {
  pendingCount: number;
}

interface RunMigrationsOptions {
  databaseUrl?: string;
  advanceRef?: string;
  info?: (message: string) => void;
}

async function readMigrationStatus(
  databaseUrl: string,
): Promise<MigrationStatus[]> {
  const output = await runPrismaCommand(
    ["migration", "status", "--db", databaseUrl, "--json"],
    true,
  );
  const envelope = parsePrismaResult<MigrationStatusResult>(output);
  return assertPrismaSuccess(envelope, "prisma migration status").spaces;
}

export async function runPendingMigrations({
  databaseUrl = resolveDatabaseUrl(),
  advanceRef,
  info = console.log,
}: RunMigrationsOptions = {}): Promise<MigrationRunResult> {
  const spaces = await readMigrationStatus(databaseUrl);
  const pendingCount = spaces
    .flatMap((space) => space.migrations)
    .filter((migration) => migration.status === "pending").length;
  if (pendingCount === 0) {
    info("No pending database migrations.");
    return { pendingCount: 0 };
  }

  const args = ["db", "migrate", "--db", databaseUrl, "--no-interactive"];
  if (advanceRef) args.push("--advance-ref", advanceRef);
  await runPrismaCommand(args);
  info(`Applied ${pendingCount} pending database migration(s).`);
  return { pendingCount };
}
