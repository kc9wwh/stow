import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getUploadsDir } from "@/db";

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function saveBase64Upload(base64Data: string, mimeType: string): string {
  const uploadsDir = getUploadsDir();
  fs.mkdirSync(uploadsDir, { recursive: true });

  const ext = MIME_TO_EXT[mimeType.toLowerCase()] ?? "jpg";
  const filename = `${crypto.randomUUID()}.${ext}`;
  const cleanBase64 = base64Data.includes(",") ? base64Data.split(",")[1] : base64Data;
  const buffer = Buffer.from(cleanBase64, "base64");

  if (buffer.byteLength > 10 * 1024 * 1024) {
    throw new Error("Uploaded image exceeds 10 MB limit");
  }

  fs.writeFileSync(path.join(uploadsDir, filename), buffer);
  return filename;
}

export function resolveSafeUploadPath(filename: string): string | null {
  if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(filename)) {
    return null;
  }
  const uploadsDir = getUploadsDir();
  const resolved = path.resolve(uploadsDir, filename);
  if (!resolved.startsWith(path.resolve(uploadsDir) + path.sep)) {
    return null;
  }
  return resolved;
}
