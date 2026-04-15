/**
 * Content Monitor Agent — Scraper
 *
 * Fetches official government pages and extracts main content as plain text.
 * Uses hash-based deduplication to avoid re-processing unchanged pages.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { CONTENT_SELECTORS, GUARDRAILS, SNAPSHOTS_PATH } from "./config.mjs";

// ─── Snapshot management ─────────────────────────────────────────────

export function loadSnapshots() {
  if (!existsSync(SNAPSHOTS_PATH)) return {};
  try {
    return JSON.parse(readFileSync(SNAPSHOTS_PATH, "utf-8"));
  } catch {
    return {};
  }
}

export function saveSnapshots(snapshots) {
  writeFileSync(SNAPSHOTS_PATH, JSON.stringify(snapshots, null, 2));
}

function hashContent(text) {
  return createHash("sha256").update(text).digest("hex");
}

// ─── HTML → plain text extraction ────────────────────────────────────

/**
 * Extract main content from HTML without a heavy DOM parser.
 * Strategy:
 * 1. Try to find content within known selectors using regex
 * 2. Strip all HTML tags
 * 3. Collapse whitespace
 * 4. Truncate to MAX_CHARS_PER_PAGE
 *
 * This is intentionally simple. Government pages are well-structured
 * and we only need the text content for change detection, not rendering.
 */
function extractMainContent(html, url) {
  let content = html;

  // Determine which selectors to try based on domain
  const domain = Object.keys(CONTENT_SELECTORS).find((d) => url.includes(d));
  const selectors = CONTENT_SELECTORS[domain] || CONTENT_SELECTORS.default;

  // Try to extract content from known main content areas
  for (const selector of selectors) {
    // Match <main>, <article>, or elements with id/class
    const patterns = [
      new RegExp(`<${selector}[^>]*>([\\s\\S]*?)<\\/${selector}>`, "i"),
      new RegExp(
        `<[a-z]+[^>]*(?:id|class)=["'][^"']*${selector}[^"']*["'][^>]*>([\\s\\S]*?)<\\/[a-z]+>`,
        "i",
      ),
    ];

    for (const pattern of patterns) {
      const match = html.match(pattern);
      if (match?.[1] && match[1].length > 200) {
        content = match[1];
        break;
      }
    }
    if (content !== html) break;
  }

  // Strip script and style blocks
  content = content.replace(/<script[\s\S]*?<\/script>/gi, "");
  content = content.replace(/<style[\s\S]*?<\/style>/gi, "");
  content = content.replace(/<nav[\s\S]*?<\/nav>/gi, "");
  content = content.replace(/<footer[\s\S]*?<\/footer>/gi, "");
  content = content.replace(/<header[\s\S]*?<\/header>/gi, "");

  // Strip all HTML tags
  content = content.replace(/<[^>]+>/g, " ");

  // Decode common HTML entities
  content = content
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");

  // Collapse whitespace
  content = content.replace(/\s+/g, " ").trim();

  // Truncate to budget
  if (content.length > GUARDRAILS.MAX_CHARS_PER_PAGE) {
    content = `${content.substring(0, GUARDRAILS.MAX_CHARS_PER_PAGE)} [truncated]`;
  }

  return content;
}

// ─── Fetch with retry and rate limiting ──────────────────────────────

async function fetchWithRetry(url, retries = GUARDRAILS.MAX_RETRIES) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), GUARDRAILS.REQUEST_TIMEOUT_MS);

      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent":
            "KnowAutism-ContentMonitor/1.0 (https://knowautism.ca; automated content freshness check)",
          Accept: "text/html",
        },
      });

      clearTimeout(timeout);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      return await response.text();
    } catch (err) {
      if (attempt === retries) {
        throw err;
      }
      // Exponential backoff
      await new Promise((r) => setTimeout(r, GUARDRAILS.REQUEST_DELAY_MS * (attempt + 1)));
    }
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ─── Main scrape function ────────────────────────────────────────────

/**
 * Scrapes all program URLs. Returns only programs whose content has changed.
 *
 * @param {Array} programs - From loadPrograms()
 * @returns {{ changed: Array, unchanged: number, errors: Array, snapshots: Object }}
 */
export async function scrapeAll(programs) {
  const snapshots = loadSnapshots();
  const changed = [];
  const errors = [];
  let unchanged = 0;

  // Sort by priority weight (highest first) so most important programs
  // are processed first if we hit budget limits
  const sorted = [...programs].sort((a, b) => b.priorityWeight - a.priorityWeight);

  for (const program of sorted) {
    try {
      console.log(`  Fetching: ${program.name} (${program.officialUrl})`);

      const html = await fetchWithRetry(program.officialUrl);
      const extracted = extractMainContent(html, program.officialUrl);
      const hash = hashContent(extracted);

      const previousHash = snapshots[program.id]?.hash;

      if (GUARDRAILS.SKIP_UNCHANGED && hash === previousHash) {
        console.log(`  ⏭ Unchanged: ${program.name}`);
        unchanged++;
      } else {
        console.log(
          `  🔄 Changed: ${program.name} (${previousHash ? "content differs" : "first scan"})`,
        );
        changed.push({
          ...program,
          extractedContent: extracted,
          contentHash: hash,
          isFirstScan: !previousHash,
        });
      }

      // Update snapshot
      snapshots[program.id] = {
        hash,
        lastChecked: new Date().toISOString(),
        url: program.officialUrl,
        charCount: extracted.length,
      };
    } catch (err) {
      console.error(`  ✗ Error fetching ${program.name}: ${err.message}`);
      errors.push({
        programId: program.id,
        programName: program.name,
        url: program.officialUrl,
        error: err.message,
      });
    }

    // Rate limit: don't hammer government sites
    await sleep(GUARDRAILS.REQUEST_DELAY_MS);
  }

  return { changed, unchanged, errors, snapshots };
}
