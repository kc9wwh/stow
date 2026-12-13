import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/db/schema";
import { appSettings } from "@/db/schema";
import { parseWeekStartDay, type WeekStartDay } from "@/lib/format";

export const WEEK_START_DAY_SETTING_KEY = "week_start_day";

export function getWeekStartDaySetting(
  db: BetterSQLite3Database<typeof schema>
): WeekStartDay {
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, WEEK_START_DAY_SETTING_KEY))
    .get();
  return parseWeekStartDay(row?.value, 1);
}

export function setWeekStartDaySetting(
  db: BetterSQLite3Database<typeof schema>,
  weekStartDay: WeekStartDay
): void {
  const now = new Date().toISOString();
  db.insert(appSettings)
    .values({
      key: WEEK_START_DAY_SETTING_KEY,
      value: String(weekStartDay),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value: String(weekStartDay), updatedAt: now },
    })
    .run();
}
