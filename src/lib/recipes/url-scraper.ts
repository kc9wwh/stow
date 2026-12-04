import dns from "node:dns/promises";
import net from "node:net";
import type { AIProvider, ExtractedRecipeResult } from "@/lib/ai/types";
import { parseIngredientLine } from "./ingredient-parser";
import {
  detectIngredientSectionHeader,
  isLikelyIngredientLine,
  normalizeSectionName,
} from "./sections";

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const EXIT_INGREDIENTS_HEADINGS = new Set([
  "instructions",
  "directions",
  "steps",
  "method",
  "preparation",
  "notes",
  "recipe notes",
  "tips",
  "nutrition",
  "nutrition information",
  "equipment",
  "video",
]);

export function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&ndash;/gi, "–")
    .replace(/&mdash;/gi, "—")
    .replace(/&frac12;/gi, "1/2")
    .replace(/&frac14;/gi, "1/4")
    .replace(/&frac34;/gi, "3/4")
    .replace(/&frac13;/gi, "1/3")
    .replace(/&frac23;/gi, "2/3")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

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
      .map((s) => decodeHtmlEntities(s).trim())
      .filter(Boolean);
  }
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item === "string") {
        const clean = decodeHtmlEntities(item).trim();
        if (clean) out.push(clean);
      } else if (item && typeof item === "object") {
        const obj = item as Record<string, unknown>;
        if (typeof obj.text === "string" && obj.text.trim()) {
          out.push(decodeHtmlEntities(obj.text).trim());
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

function isIngredientsContainerAttrs(tag: string, attrs: string): boolean {
  if (tag !== "div" && tag !== "section" && tag !== "aside" && tag !== "article") {
    return false;
  }
  return /(?:class|id)=["'][^"']*(?:wprm-recipe-ingredients-container|tasty-recipes-ingredients|mv-create-ingredients|mntl-structured-ingredients|recipe-ingredients|ingredients-section|ingredients-list|\bingredients\b)[^"']*["']/i.test(
    attrs
  );
}

function hasHeadingClass(attrs: string): boolean {
  return /(?:class|id)=["'][^"']*(?:group-name|group-title|section-title|list-heading|ingredient-heading|ingredient-group-title)[^"']*["']/i.test(
    attrs
  );
}

export function extractHtmlIngredientSections(
  html: string
): Array<{ section: string; rawText: string }> {
  const cleanedHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ");

  const results: Array<{ section: string; rawText: string }> = [];

  interface StackFrame {
    tag: string;
    isIngredientsContainer: boolean;
    isListItem: boolean;
    isHeadingCandidate: boolean;
    hasHeadingMarker: boolean;
    text: string;
  }

  const stack: StackFrame[] = [];
  let containerDepthCount = 0;
  let inUnwrappedIngredients = false;
  let currentSection: string | null = null;

  const tokenRegex = /<(\/?)([a-zA-Z0-9]+)([^>]*?)(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(cleanedHtml)) !== null) {
    if (match[5] !== undefined) {
      const decoded = decodeHtmlEntities(match[5]);
      for (const frame of stack) {
        if (frame.isListItem || frame.isHeadingCandidate) {
          frame.text += decoded;
        }
      }
      continue;
    }

    const isClosing = match[1] === "/";
    const tag = match[2].toLowerCase();
    const attrs = match[3] ?? "";
    const isSelfClosing = match[4] === "/" || VOID_TAGS.has(tag);

    if (!isClosing) {
      if (isSelfClosing) {
        for (const frame of stack) {
          if (frame.isListItem || frame.isHeadingCandidate) {
            frame.text += " ";
          }
        }
        continue;
      }

      const inIngredients = containerDepthCount > 0 || inUnwrappedIngredients;
      const inListItem = stack.some((f) => f.isListItem);
      const isContainer = isIngredientsContainerAttrs(tag, attrs);
      if (isContainer) containerDepthCount++;

      const isListItem = inIngredients && tag === "li" && !inListItem;
      const isHeadingMarker = HEADING_TAGS.has(tag) || hasHeadingClass(attrs);
      const isHeadingCandidate =
        !inListItem &&
        (HEADING_TAGS.has(tag) ||
          (inIngredients &&
            (isHeadingMarker || tag === "p" || tag === "strong" || tag === "b")));

      // Any nested block inside a heading candidate that's a list/item invalidates simple heading capture
      if ((tag === "ul" || tag === "ol" || tag === "li") && !inListItem) {
        for (const frame of stack) {
          if (frame.tag === "div" || frame.tag === "p") {
            frame.isHeadingCandidate = false;
          }
        }
      }

      stack.push({
        tag,
        isIngredientsContainer: isContainer,
        isListItem,
        isHeadingCandidate,
        hasHeadingMarker: isHeadingMarker,
        text: "",
      });
    } else {
      // Pop matching tag from stack
      let idx = stack.length - 1;
      while (idx >= 0 && stack[idx].tag !== tag) {
        idx--;
      }
      if (idx < 0) continue;

      const popped = stack.splice(idx);
      for (let k = popped.length - 1; k >= 0; k--) {
        const frame = popped[k];
        if (frame.isIngredientsContainer) {
          containerDepthCount = Math.max(0, containerDepthCount - 1);
          if (containerDepthCount === 0) {
            currentSection = null;
          }
        }

        const rawFrameText = frame.text.replace(/\s+/g, " ").trim();
        const inIngredients = containerDepthCount > 0 || inUnwrappedIngredients;

        if (HEADING_TAGS.has(frame.tag) && rawFrameText) {
          const norm = normalizeSectionName(rawFrameText);
          const lower = norm?.toLowerCase() ?? "";
          if (lower === "ingredients" || lower === "what you need") {
            inUnwrappedIngredients = true;
            currentSection = null;
            continue;
          }
          if (inUnwrappedIngredients && EXIT_INGREDIENTS_HEADINGS.has(lower)) {
            inUnwrappedIngredients = false;
            currentSection = null;
            continue;
          }
        }

        if (!inIngredients) continue;

        if (frame.isListItem && rawFrameText) {
          const explicitHeader = detectIngredientSectionHeader(rawFrameText);
          if (explicitHeader) {
            currentSection = explicitHeader;
          } else if (currentSection) {
            results.push({ section: currentSection, rawText: rawFrameText });
          }
        } else if (frame.isHeadingCandidate && rawFrameText) {
          const norm = normalizeSectionName(rawFrameText);
          const lower = norm?.toLowerCase() ?? "";
          if (
            norm &&
            norm.length <= 80 &&
            lower !== "ingredients" &&
            lower !== "what you need" &&
            !EXIT_INGREDIENTS_HEADINGS.has(lower) &&
            (frame.hasHeadingMarker ||
              detectIngredientSectionHeader(rawFrameText) !== null ||
              (!isLikelyIngredientLine(rawFrameText) &&
                norm.split(/\s+/).length <= 6))
          ) {
            currentSection = norm;
          }
        }
      }

      for (const frame of stack) {
        if (frame.isListItem || frame.isHeadingCandidate) {
          frame.text += " ";
        }
      }
    }
  }

  return results;
}

function normalizeForAlignment(text: string): string {
  return decodeHtmlEntities(text)
    .toLowerCase()
    .replace(/[^\w\s/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function alignmentScore(a: string, b: string): number {
  const normA = normalizeForAlignment(a);
  const normB = normalizeForAlignment(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;
  if (
    (normA.length >= 4 && normB.includes(normA)) ||
    (normB.length >= 4 && normA.includes(normB))
  ) {
    return 0.9;
  }

  const tokensA = new Set(normA.split(" ").filter(Boolean));
  const tokensB = new Set(normB.split(" ").filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

function enrichIngredientsWithHtmlSections<
  T extends { rawText: string; section: string | null },
>(ingredients: T[], html: string): T[] {
  const htmlItems = extractHtmlIngredientSections(html);
  if (htmlItems.length === 0 || ingredients.length === 0) {
    return ingredients;
  }

  const assignedSections: Array<string | null> = ingredients.map((i) => i.section);
  let cursor = 0;
  let matchedCount = 0;
  const matchedSections = new Set<string>();

  for (let i = 0; i < ingredients.length; i++) {
    const windowEnd = Math.min(htmlItems.length - 1, cursor + 4);
    let bestIdx = -1;
    let bestScore = 0;

    for (let j = cursor; j <= windowEnd; j++) {
      const score = alignmentScore(ingredients[i].rawText, htmlItems[j].rawText);
      if (score >= 0.6 && score > bestScore) {
        bestScore = score;
        bestIdx = j;
        if (score >= 0.99) break;
      }
    }

    if (bestIdx !== -1) {
      assignedSections[i] = htmlItems[bestIdx].section;
      matchedSections.add(htmlItems[bestIdx].section.toLowerCase());
      cursor = bestIdx + 1;
      matchedCount++;
    }
  }

  const enoughMatched =
    matchedCount > 0 &&
    (matchedSections.size >= 2 || matchedCount / ingredients.length >= 0.5);

  if (!enoughMatched) {
    return ingredients;
  }

  return ingredients.map((ing, idx) => ({
    ...ing,
    section: assignedSections[idx] ?? ing.section,
  }));
}

export function extractRecipeFromJsonLd(html: string): ExtractedRecipeResult | null {
  const scriptRegex =
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const recipeNode = findRecipeNode(parsed);
      if (!recipeNode) continue;

      const title =
        typeof recipeNode.name === "string"
          ? decodeHtmlEntities(recipeNode.name).trim()
          : "";
      const rawIngredients = Array.isArray(recipeNode.recipeIngredient)
        ? recipeNode.recipeIngredient.filter((x): x is string => typeof x === "string")
        : [];
      const instructions = extractInstructions(recipeNode.recipeInstructions);

      if (!title || rawIngredients.length === 0 || instructions.length === 0) {
        continue;
      }

      let currentSection: string | null = null;
      let ingredients: Array<{
        rawText: string;
        canonicalName: string;
        quantity: number | null;
        unit: string | null;
        prepNote: string | null;
        section: string | null;
      }> = [];

      for (const rawLine of rawIngredients) {
        const decoded = decodeHtmlEntities(rawLine).trim();
        if (!decoded) continue;
        const header = detectIngredientSectionHeader(decoded);
        if (header) {
          currentSection = header;
          continue;
        }
        const parsedLine = parseIngredientLine(decoded);
        ingredients.push({
          rawText: parsedLine.rawText,
          canonicalName: parsedLine.canonicalName,
          quantity: parsedLine.quantity,
          unit: parsedLine.unit,
          prepNote: parsedLine.prepNote,
          section: currentSection,
        });
      }

      if (ingredients.length === 0) {
        continue;
      }

      if (ingredients.every((ing) => ing.section === null)) {
        ingredients = enrichIngredientsWithHtmlSections(ingredients, html);
      }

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
            ? decodeHtmlEntities(recipeNode.description).trim().slice(0, 300)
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
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, (_m, inner) => {
        const text = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        return text ? `\n\n## ${text}\n` : "\n";
      })
      .replace(/<\/(?:p|div|section|article|ul|ol|li|tr)>/gi, "\n\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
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
