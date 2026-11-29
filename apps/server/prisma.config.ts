import { definePrismaConfig } from "@prisma/cli-engine";
import { defineConfig as ormConfig } from "@prisma/orm-postgres/config";
import { resolveDatabaseUrl } from "./src/database-url.js";

export default definePrismaConfig({
  orm: ormConfig({
    contract: "./src/prisma/contract.prisma",
    db: {
      connection: resolveDatabaseUrl(),
    },
    migrations: {
      dir: "./migrations",
    },
  }),
});
