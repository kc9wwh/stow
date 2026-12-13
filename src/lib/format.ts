export function formatCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) {
    return "$0.00";
  }
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toFixed(2)}`;
}

export function formatShortDate(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return "Never";
  const datePart = isoOrDate.slice(0, 10);
  const parsed = new Date(`${datePart}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoOrDate;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export type WeekStartDay = 0 | 1; // 0 = Sunday, 1 = Monday

const ALL_DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function parseWeekStartDay(
  value: unknown,
  fallback: WeekStartDay = 1
): WeekStartDay {
  if (value === 0 || value === "0") return 0;
  if (value === 1 || value === "1") return 1;
  return fallback;
}

export function isValidIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

export function getWeekStartIso(
  weekStartDay: WeekStartDay = 1,
  offsetWeeks = 0,
  baseIso?: string
): string {
  const base = baseIso ? new Date(`${baseIso}T12:00:00Z`) : new Date();
  const day = base.getUTCDay();
  const diff = -((day - weekStartDay + 7) % 7);
  const start = new Date(
    Date.UTC(
      base.getUTCFullYear(),
      base.getUTCMonth(),
      base.getUTCDate() + diff + offsetWeeks * 7
    )
  );
  return start.toISOString().slice(0, 10);
}

export function getMondayIso(offsetWeeks = 0, baseIso?: string): string {
  return getWeekStartIso(1, offsetWeeks, baseIso);
}

export function getOrderedDayNames(startDay: number = 1): string[] {
  const normalized = ((Math.trunc(startDay) % 7) + 7) % 7;
  return Array.from({ length: 7 }, (_, i) => ALL_DAY_NAMES[(normalized + i) % 7]);
}

export function getWeekdayFromIsoDate(isoDate: string): number {
  const parsed = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return 1;
  return parsed.getUTCDay();
}

export function getOrderedDayNamesForWeekStartDate(weekStartDate: string): string[] {
  return getOrderedDayNames(getWeekdayFromIsoDate(weekStartDate));
}

export function translateDayOfWeekOffset(
  dayOffset: number,
  sourceWeekStartDate: string,
  targetWeekStartDate: string
): number {
  const clamped = Math.max(0, Math.min(6, Math.trunc(dayOffset)));
  const srcStartDay = getWeekdayFromIsoDate(sourceWeekStartDate);
  const dstStartDay = getWeekdayFromIsoDate(targetWeekStartDate);
  const actualWeekday = (srcStartDay + clamped) % 7;
  return (actualWeekday - dstStartDay + 7) % 7;
}

function readFileAsDataUrl(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve({
        base64: result,
        mimeType: file.type || "image/jpeg",
      });
    };
    reader.onerror = () => reject(new Error("Failed to read selected file"));
    reader.readAsDataURL(file);
  });
}

export async function fileToImageInput(
  file: File
): Promise<{ base64: string; mimeType: string }> {
  const MAX_DIM = 1600;
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Image load failed"));
        el.src = objectUrl;
      });

      const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
      const targetW = Math.max(1, Math.round(img.width * scale));
      const targetH = Math.max(1, Math.round(img.height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return readFileAsDataUrl(file);
      }

      ctx.drawImage(img, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
      return {
        base64: dataUrl,
        mimeType: "image/jpeg",
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return readFileAsDataUrl(file);
  }
}
