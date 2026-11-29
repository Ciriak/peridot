import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveDatabaseUrl } from "../src/database-url.js";
import { runPrismaCommand } from "./prisma-cli.js";

async function main(): Promise<void> {
  await runPrismaCommand([
    "db",
    "verify",
    "--db",
    resolveDatabaseUrl(),
    "--json",
  ]);
  console.log("PostgreSQL schema and migration marker verified.");
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
