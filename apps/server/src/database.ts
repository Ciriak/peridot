import postgres, { type PostgresClient } from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import type { Contract } from "./prisma/contract.js";
import contractJson from "./prisma/contract.json" with { type: "json" };

export type Database = PostgresClient<Contract>;

const contract = contractFromJson<Contract>(contractJson);

export function createDatabase(databaseUrl: string): Database {
  return postgres({
    contract,
    url: databaseUrl,
    poolOptions: {
      connectionTimeoutMillis: 20_000,
      idleTimeoutMillis: 30_000,
    },
  });
}
