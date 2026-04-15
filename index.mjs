#!/usr/bin/env node

/**
 * KnowAutism Content Monitor Agent — Orchestrator
 *
 * Checks all program source URLs for content changes and reports findings.
 *
 * Flow:
 * 1. Load programs from programs.json (all 10 programs + their official URLs)
 * 2. Scrape each official page, extract text, compare hash to last run
 * 3. Send ONLY changed content to Claude API for analysis (token guardrail)
 * 4. Create a GitHub issue with findings (or print to stdout if no token)
 *
 * Usage:
 *   node agents/content-monitor/index.mjs              # Full run
 *   node agents/content-monitor/index.mjs --dry-run    # Scrape only, no API call
 *   node agents/content-monitor/index.mjs --force      # Ignore hashes, analyze all
 *
 * Environment variables:
 *   ANTHROPIC_API_KEY    — Required for analysis (skip with --dry-run)
 *   GITHUB_TOKEN         — Required for issue creation (falls back to stdout)
 *   GITHUB_REPOSITORY    — owner/repo (auto-set in GitHub Actions)
 */

import { analyzeChanges } from "./analyzer.mjs";
import { loadPrograms } from "./config.mjs";
import { createGitHubIssue } from "./reporter.mjs";
import { saveSnapshots, scrapeAll } from "./scraper.mjs";

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const FORCE = args.includes("--force");

async function main() {
  console.log("╔══════════════════════════════════════════════════╗");
  console.log("║  KnowAutism Content Monitor Agent               ║");
  console.log("╚══════════════════════════════════════════════════╝");
  console.log("");

  if (DRY_RUN) console.log("  Mode: DRY RUN (scrape only, no API calls)\n");
  if (FORCE) console.log("  Mode: FORCE (ignoring cached hashes)\n");

  // ─── Step 1: Load programs ───────────────────────────────────────
  console.log("Step 1: Loading programs from programs.json...");
  const programs = loadPrograms();
  console.log(`  Found ${programs.length} programs\n`);

  // If --force, clear snapshots so everything looks "changed"
  if (FORCE) {
    saveSnapshots({});
    console.log("  Cleared cached snapshots (--force mode)\n");
  }

  // ─── Step 2: Scrape official sources ─────────────────────────────
  console.log("Step 2: Scraping official government pages...");
  const scrapeResult = await scrapeAll(programs);
  console.log(
    `\n  Results: ${scrapeResult.changed.length} changed, ${scrapeResult.unchanged} unchanged, ${scrapeResult.errors.length} errors\n`,
  );

  // Save updated snapshots (hashes + timestamps)
  saveSnapshots(scrapeResult.snapshots);
  console.log("  Snapshots saved.\n");

  // ─── Step 3: Analyze changes with Claude API ────────────────────
  let analysisResult = {
    findings: [],
    tokensUsed: 0,
    skippedDueToBudget: false,
  };

  if (DRY_RUN) {
    console.log("Step 3: SKIPPED (dry run mode)\n");
    if (scrapeResult.changed.length > 0) {
      console.log("  Programs with content changes:");
      for (const p of scrapeResult.changed) {
        console.log(`    - ${p.name} (${p.isFirstScan ? "first scan" : "content differs"})`);
      }
      console.log("");
    }
  } else if (scrapeResult.changed.length === 0) {
    console.log("Step 3: No changes detected. Skipping API call.\n");
  } else {
    console.log(`Step 3: Analyzing ${scrapeResult.changed.length} changed program(s)...`);
    analysisResult = await analyzeChanges(scrapeResult.changed);
    console.log(`\n  Findings: ${analysisResult.findings?.length || 0} change(s) detected\n`);
  }

  // ─── Step 4: Report ──────────────────────────────────────────────
  const report = {
    runDate: new Date().toISOString(),
    totalPrograms: programs.length,
    unchangedCount: scrapeResult.unchanged,
    changedCount: scrapeResult.changed.length,
    findings: analysisResult.findings || [],
    errors: scrapeResult.errors,
    tokensUsed: analysisResult.tokensUsed || 0,
    skippedDueToBudget: analysisResult.skippedDueToBudget || false,
  };

  if (DRY_RUN) {
    console.log("Step 4: SKIPPED (dry run mode)\n");
    console.log("─── Dry Run Summary ───");
    console.log(`  Programs: ${report.totalPrograms}`);
    console.log(`  Changed:  ${report.changedCount}`);
    console.log(`  Unchanged: ${report.unchangedCount}`);
    console.log(`  Errors:   ${report.errors.length}`);
  } else {
    const actionableFindings = (report.findings || []).filter(
      (f) => f.recommendation !== "ignore" && f.changeType !== "none",
    );

    if (actionableFindings.length === 0 && report.errors.length === 0) {
      console.log("Step 4: All content up to date. No issue needed.\n");
    } else {
      console.log("Step 4: Creating GitHub issue...");
      await createGitHubIssue(report);
    }
  }

  // ─── Summary ─────────────────────────────────────────────────────
  console.log("\n╔══════════════════════════════════════════════════╗");
  console.log("║  Run Complete                                    ║");
  console.log("╚══════════════════════════════════════════════════╝");
  console.log(`  Programs checked:  ${report.totalPrograms}`);
  console.log(`  Content changed:   ${report.changedCount}`);
  console.log(`  Unchanged:         ${report.unchangedCount}`);
  console.log(`  Fetch errors:      ${report.errors.length}`);
  console.log(`  API tokens used:   ${report.tokensUsed}`);
  console.log(`  Findings:          ${(report.findings || []).length}`);
  console.log("");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
