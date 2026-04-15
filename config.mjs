/**
 * Content Monitor Agent — Configuration & Guardrails
 *
 * Token budget strategy:
 * 1. Hash-based dedup: skip API calls entirely for unchanged pages
 * 2. Text extraction: strip HTML → plain text (10x fewer tokens)
 * 3. Batch analysis: one API call for all changed programs (not N calls)
 * 4. Model tiering: Haiku for change detection, Sonnet only if escalated
 * 5. Hard budget cap: abort if estimated tokens exceed MAX_TOKENS_PER_RUN
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── Guardrails ──────────────────────────────────────────────────────
export const GUARDRAILS = {
  // Max tokens (input + output) per full run across all programs
  MAX_TOKENS_PER_RUN: 30_000,

  // Max characters of extracted text per page (≈ tokens/4)
  MAX_CHARS_PER_PAGE: 8_000,

  // Delay between HTTP requests to government sites (ms)
  REQUEST_DELAY_MS: 2_000,

  // HTTP request timeout (ms)
  REQUEST_TIMEOUT_MS: 15_000,

  // Max retries per URL on transient failure
  MAX_RETRIES: 2,

  // Claude model for change detection (cheap)
  ANALYSIS_MODEL: "claude-haiku-4-5-20251001",

  // Max output tokens for the analysis response
  MAX_OUTPUT_TOKENS: 4_000,

  // Skip API call entirely if content hash unchanged
  SKIP_UNCHANGED: true,
};

// ─── Programs source ─────────────────────────────────────────────────
const PROGRAMS_PATH = resolve(__dirname, "../../src/data/rules/programs.json");

export function loadPrograms() {
  const raw = readFileSync(PROGRAMS_PATH, "utf-8");
  const data = JSON.parse(raw);
  return data.programs.map((p) => ({
    id: p.id,
    name: p.name,
    officialUrl: p.official_url,
    category: p.category,
    priorityWeight: p.priority_weight,
    currentData: {
      shortDescription: p.short_description,
      eligibility: p.eligibility,
      fundingReference: p.funding_reference || null,
      applicationSteps: p.application_steps,
      deadlines: p.deadlines,
      commonMistakes: p.common_mistakes,
    },
  }));
}

// ─── Snapshots path ──────────────────────────────────────────────────
export const SNAPSHOTS_PATH = resolve(__dirname, "snapshots.json");

// ─── CSS selectors for content extraction by domain ──────────────────
// Government sites have predictable main content areas. Extracting only
// the main content avoids sending nav/footer/sidebar tokens to the LLM.
export const CONTENT_SELECTORS = {
  "ontario.ca": ["main", "#pagecontent", ".page-content", "article"],
  "canada.ca": ["main", "#wb-cont", ".mwsgeneric-base-html", "article"],
  default: ["main", "article", "#content", ".content", "body"],
};
