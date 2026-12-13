import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { runMigrations } from "@/db/migrate";
import * as schema from "@/db/schema";
import { seedDatabaseIfEmpty } from "@/db/seed";
import { exportStowBackup, importStowBackup } from "@/lib/backup/service";
import {
  getMondayIso,
  getOrderedDayNames,
  getOrderedDayNamesForWeekStartDate,
  getWeekStartIso,
  isValidIsoDate,
  parseWeekStartDay,
  translateDayOfWeekOffset,
} from "@/lib/format";
import {
  getWeekStartDaySetting,
  setWeekStartDaySetting,
} from "@/lib/settings/week-start";

const tempDirs: string[] = [];

function createTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), "stow-weekstart-test-"));
  tempDirs.push(uploadsDir);
  return { sqlite, db, uploadsDir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Configurable Week Start Helpers (Sunday vs Monday)", () => {
  it("computes Sunday and Monday week boundaries accurately across weekdays and year rollover", () => {
    // 2026-12-06 is Sunday; 2026-12-07 is Monday; 2026-12-12 is Saturday
    expect(getWeekStartIso(1, 0, "2026-12-06")).toBe("2026-11-30");
    expect(getWeekStartIso(0, 0, "2026-12-06")).toBe("2026-12-06");

    expect(getWeekStartIso(1, 0, "2026-12-07")).toBe("2026-12-07");
    expect(getWeekStartIso(0, 0, "2026-12-07")).toBe("2026-12-06");

    expect(getWeekStartIso(1, 0, "2026-12-12")).toBe("2026-12-07");
    expect(getWeekStartIso(0, 0, "2026-12-12")).toBe("2026-12-06");

    // Shifting weeks forward and backward
    expect(getWeekStartIso(0, -1, "2026-12-06")).toBe("2026-11-29");
    expect(getWeekStartIso(0, 1, "2026-12-27")).toBe("2027-01-03");
    expect(getMondayIso(0, "2026-12-06")).toBe("2026-11-30");
  });

  it("orders day names accurately from Sunday, Monday, or any weekStartDate", () => {
    expect(getOrderedDayNames(1)).toEqual([
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
      "Sun",
    ]);
    expect(getOrderedDayNames(0)).toEqual([
      "Sun",
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
    ]);
    expect(getOrderedDayNamesForWeekStartDate("2026-12-07")).toEqual([
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
      "Sun",
    ]);
    expect(getOrderedDayNamesForWeekStartDate("2026-12-06")).toEqual([
      "Sun",
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
    ]);
  });

  it("translates dayOfWeek offsets cleanly when copying across Monday and Sunday weeks", () => {
    const monStart = "2026-11-30"; // Monday
    const sunStart = "2026-12-06"; // Sunday

    // Mon(0) in Mon-week -> offset 1 in Sun-week
    expect(translateDayOfWeekOffset(0, monStart, sunStart)).toBe(1);
    // Tue(1) in Mon-week -> offset 2 in Sun-week
    expect(translateDayOfWeekOffset(1, monStart, sunStart)).toBe(2);
    // Sun(6) in Mon-week -> offset 0 in Sun-week
    expect(translateDayOfWeekOffset(6, monStart, sunStart)).toBe(0);

    // Sun(0) in Sun-week -> offset 6 in Mon-week
    expect(translateDayOfWeekOffset(0, sunStart, monStart)).toBe(6);
    // Mon(1) in Sun-week -> offset 0 in Mon-week
    expect(translateDayOfWeekOffset(1, sunStart, monStart)).toBe(0);

    // Same start day preserves offset verbatim
    expect(translateDayOfWeekOffset(3, monStart, "2026-12-07")).toBe(3);
    expect(translateDayOfWeekOffset(3, sunStart, "2026-12-13")).toBe(3);
  });

  it("validates ISO dates and parses weekStartDay safely", () => {
    expect(isValidIsoDate("2026-12-06")).toBe(true);
    expect(isValidIsoDate("2026-02-30")).toBe(false);
    expect(isValidIsoDate("bad-date")).toBe(false);
    expect(parseWeekStartDay("0")).toBe(0);
    expect(parseWeekStartDay(0)).toBe(0);
    expect(parseWeekStartDay("1")).toBe(1);
    expect(parseWeekStartDay("invalid", 1)).toBe(1);
  });
});

describe("Configurable Week Start SQLite & Backup Integration", () => {
  it("defaults week_start_day to Monday (1), persists Sunday (0), and survives backup round-trip", () => {
    const src = createTestDb();
    seedDatabaseIfEmpty(src.db);

    expect(getWeekStartDaySetting(src.db)).toBe(1);
    setWeekStartDaySetting(src.db, 0);
    expect(getWeekStartDaySetting(src.db)).toBe(0);

    const row = src.db
      .select()
      .from(schema.appSettings)
      .where(eq(schema.appSettings.key, "week_start_day"))
      .get();
    expect(row?.value).toBe("0");

    const backup = exportStowBackup(src.db, {
      includeUploads: false,
      uploadsDir: src.uploadsDir,
    });
    const dst = createTestDb();
    importStowBackup(dst.db, backup, { uploadsDir: dst.uploadsDir });
    expect(getWeekStartDaySetting(dst.db)).toBe(0);
  });
});
