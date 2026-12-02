import dns from "node:dns/promises";
import net from "node:net";
import type { AIProvider, ExtractedRecipeResult } from "@/lib/ai/types";
import { parseIngredientLine } from "./ingredient-parser";

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (lower.startsWith("fe80")) return true;
    if (lower.startsWith("::ffff:")) {
      return isPrivateOrReservedIp(lower.replace("::ffff:", ""));
    }
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Invalid recipe URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http and https URLs are supported");
  }

  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("Local or private network URLs are not permitted");
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error("Private IP addresses are not permitted");
    }
    return url;
  }

  const resolved = await dns.lookup(host, { all: true });
  if (resolved.length === 0) {
    throw new Error("Could not resolve recipe URL host");
  }
  for (const addr of resolved) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new Error("Recipe URL resolves to a restricted private address");
    }
  }

  return url;
}

function parseIsoDurationMinutes(iso: unknown): number | null {
  if (typeof iso !== "string") return null;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const mins = Number(match[2] ?? 0);
  const total = hours * 60 + mins;
  return total > 0 ? total : null;
}

function parseServings(yieldVal: unknown): number {
  if (typeof yieldVal === "number" && Number.isFinite(yieldVal) && yieldVal > 0) {
    return Math.round(yieldVal);
  }
  if (Array.isArray(yieldVal) && yieldVal.length > 0) {
    return parseServings(yieldVal[0]);
  }
  if (typeof yieldVal === "string") {
    const m = yieldVal.match(/\d+/);
    if (m) return Math.max(1, Number(m[0]));
  }
  return 4;
}

function extractInstructions(raw: unknown): string[] {
  if (!raw) return [];
  if (typeof raw === "string") {
    return raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item === "string") {
        if (item.trim()) out.push(item.trim());
      } else if (item && typeof item === "object") {
        const obj = item as Record<string, unknown>;
        if (typeof obj.text === "string" && obj.text.trim()) {
          out.push(obj.text.trim());
        } else if (Array.isArray(obj.itemListElement)) {
          out.push(...extractInstructions(obj.itemListElement));
        }
      }
    }
    return out;
  }
  return [];
}

function findRecipeNode(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findRecipeNode(item);
      if (found) return found;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  const typeVal = obj["@type"];
  const isRecipe =
    typeVal === "Recipe" ||
    (Array.isArray(typeVal) && typeVal.includes("Recipe"));
  if (isRecipe) return obj;

  if (Array.isArray(obj["@graph"])) {
    return findRecipeNode(obj["@graph"]);
  }
  return null;
}

function extractRecipeFromJsonLd(html: string): ExtractedRecipeResult | null {
  const scriptRegex =
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const recipeNode = findRecipeNode(parsed);
      if (!recipeNode) continue;

      const title =
        typeof recipeNode.name === "string" ? recipeNode.name.trim() : "";
      const rawIngredients = Array.isArray(recipeNode.recipeIngredient)
        ? recipeNode.recipeIngredient.filter((x): x is string => typeof x === "string")
        : [];
      const instructions = extractInstructions(recipeNode.recipeInstructions);

      if (!title || rawIngredients.length === 0 || instructions.length === 0) {
        continue;
      }

      const ingredients = rawIngredients.map((line) => {
        const parsedLine = parseIngredientLine(line);
        return {
          rawText: parsedLine.rawText,
          canonicalName: parsedLine.canonicalName,
          quantity: parsedLine.quantity,
          unit: parsedLine.unit,
          prepNote: parsedLine.prepNote,
        };
      });

      const keywordsRaw = recipeNode.keywords;
      const tags =
        typeof keywordsRaw === "string"
          ? keywordsRaw
              .split(",")
              .map((t) => t.trim().toLowerCase())
              .filter(Boolean)
              .slice(0, 6)
          : [];

      return {
        title,
        description:
          typeof recipeNode.description === "string"
            ? recipeNode.description.trim().slice(0, 300)
            : "",
        servings: parseServings(recipeNode.recipeYield),
        prepTimeMinutes: parseIsoDurationMinutes(recipeNode.prepTime),
        cookTimeMinutes: parseIsoDurationMinutes(recipeNode.cookTime),
        ingredients,
        instructions,
        tags,
      };
    } catch {
      continue;
    }
  }

  return null;
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export async function scrapeRecipeFromUrl(
  rawUrl: string,
  aiProvider: AIProvider,
  canonicalHints: string[] = []
): Promise<{ recipe: ExtractedRecipeResult; method: "json_ld" | "ai_fallback" }> {
  const safeUrl = await assertSafeExternalUrl(rawUrl);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  let html = "";
  try {
    const res = await fetch(safeUrl.toString(), {
      signal: controller.signal,
      headers: {
        "User-Agent": "StowRecipeImporter/0.1 (+https://github.com/stow-app/stow)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch URL (HTTP ${res.status})`);
    }
    const text = await res.text();
    html = text.slice(0, 2_000_000);
  } finally {
    clearTimeout(timeout);
  }

  const jsonLdRecipe = extractRecipeFromJsonLd(html);
  if (jsonLdRecipe) {
    return { recipe: jsonLdRecipe, method: "json_ld" };
  }

  const plainText = stripHtmlToText(html).slice(0, 12000);
  const aiRecipe = await aiProvider.parseRecipeFromText(
    plainText,
    safeUrl.toString(),
    canonicalHints
  );
  return { recipe: aiRecipe, method: "ai_fallback" };
}
