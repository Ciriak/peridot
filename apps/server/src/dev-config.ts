import { mkdir } from "node:fs/promises";
import {
  DEFAULT_POSTGRES_DATABASE,
  DEFAULT_POSTGRES_HOST,
  DEFAULT_POSTGRES_PASSWORD,
  DEFAULT_POSTGRES_PORT,
  DEFAULT_POSTGRES_USER,
} from "./database-url.js";

const DEFAULT_DEV_LIBRARY_PATH = "./music";

export async function prepareDevelopmentEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  environment.PERIDOT_DATA_DIR ||= "./data";
  environment.POSTGRES_HOST ||= DEFAULT_POSTGRES_HOST;
  environment.POSTGRES_PORT ||= String(DEFAULT_POSTGRES_PORT);
  environment.POSTGRES_DB ||= DEFAULT_POSTGRES_DATABASE;
  environment.POSTGRES_USER ||= DEFAULT_POSTGRES_USER;
  environment.POSTGRES_PASSWORD ||= DEFAULT_POSTGRES_PASSWORD;
  environment.MUSIC_LIBRARY_PATH ||= DEFAULT_DEV_LIBRARY_PATH;
  await mkdir(environment.MUSIC_LIBRARY_PATH, { recursive: true });
}
