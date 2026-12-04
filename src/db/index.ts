import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { runMigrations } from "./migrate";
import { seedDatabaseIfEmpty } from "./seed";
import { reconcileRecipesAndPantryWithCatalog } from "@/lib/stores/importer";

export function getDataDir(): string {
  return process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.join(process.cwd(), "data");
}

export function getUploadsDir(): string {
  return path.join(getDataDir(), "uploads");
}

interface GlobalDbState {
  sqlite?: Database.Database;
  db?: BetterSQLite3Database<typeof schema>;
  initialized?: boolean;
}

const globalForDb = globalThis as unknown as { __stowDbState?: GlobalDbState };

function initDb(): { sqlite: Database.Database; db: BetterSQLite3Database<typeof schema> } {
  const dataDir = getDataDir();
  const uploadsDir = getUploadsDir();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const dbPath = path.join(dataDir, "stow.db");
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });

  return { sqlite, db };
}

export function getDb(): BetterSQLite3Database<typeof schema> {
  if (!globalForDb.__stowDbState) {
    globalForDb.__stowDbState = {};
  }
  const state = globalForDb.__stowDbState;
  if (!state.db || !state.sqlite) {
    const { sqlite, db } = initDb();
    state.sqlite = sqlite;
    state.db = db;
  }
  if (!state.initialized) {
    state.initialized = true;
    seedDatabaseIfEmpty(state.db);
    reconcileRecipesAndPantryWithCatalog(state.db);
  }
  return state.db;
}

export function getSqlite(): Database.Database {
  getDb();
  return globalForDb.__stowDbState!.sqlite!;
}
