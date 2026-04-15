/**
 * Content Monitor Agent — Analyzer
 *
 * Sends changed content to Claude API for comparison against current
 * programs.json data. Uses a single batched API call to minimize cost.
 *
 * Guardrails:
 * - Estimates tokens before calling API; aborts if over budget
 * - Uses Haiku (cheapest model) for change detection
 * - Single API call for all changed programs (not N separate calls)
 * - Structured output for reliable parsing
 */

import Anthropic from "@anthropic-ai/sdk";
import { GUARDRAILS } from "./config.mjs";

// Rough token estimation: ~4 chars per token
function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}

/**
 * Analyze changed programs against current data.
 *
 * @param {Array} changedPrograms - Programs with extractedContent from scraper
 * @returns {{ findings: Array, tokensUsed: number, skippedDueToBudget: boolean }}
 */
export async function analyzeChanges(changedPrograms) {
  if (changedPrograms.length === 0) {
    return { findings: [], tokensUsed: 0, skippedDueToBudget: false };
  }

  // ─── Token budget check ──────────────────────────────────────────
  const programSummaries = changedPrograms.map((p) => ({
    id: p.id,
    name: p.name,
    officialUrl: p.officialUrl,
    isFirstScan: p.isFirstScan,
    currentData: p.currentData,
    scrapedContent: p.extractedContent,
  }));

  const inputPayload = JSON.stringify(programSummaries);
  const estimatedInputTokens = estimateTokens(inputPayload) + 500; // +500 for system prompt
  const estimatedTotalTokens = estimatedInputTokens + GUARDRAILS.MAX_OUTPUT_TOKENS;

  console.log(
    `\n  Token estimate: ~${estimatedInputTokens} input + ${GUARDRAILS.MAX_OUTPUT_TOKENS} max output = ~${estimatedTotalTokens} total`,
  );

  if (estimatedTotalTokens > GUARDRAILS.MAX_TOKENS_PER_RUN) {
    console.warn(
      `  ⚠ Budget exceeded (${estimatedTotalTokens} > ${GUARDRAILS.MAX_TOKENS_PER_RUN}). Trimming to highest-priority programs.`,
    );

    // Keep only the highest-priority programs that fit within budget
    const trimmed = [];
    let runningTokens = 500 + GUARDRAILS.MAX_OUTPUT_TOKENS;

    for (const p of changedPrograms) {
      const pTokens = estimateTokens(JSON.stringify(p));
      if (runningTokens + pTokens < GUARDRAILS.MAX_TOKENS_PER_RUN) {
        trimmed.push(p);
        runningTokens += pTokens;
      } else {
        console.warn(`  ⚠ Skipping ${p.name} (budget limit)`);
      }
    }

    if (trimmed.length === 0) {
      return { findings: [], tokensUsed: 0, skippedDueToBudget: true };
    }

    changedPrograms = trimmed;
  }

  // ─── API call ────────────────────────────────────────────────────
  const client = new Anthropic();

  const systemPrompt = `You are a content monitor for KnowAutism.ca, an Ontario autism program guidance website. Your job is to compare scraped government website content against our current stored data and identify meaningful changes.

Focus ONLY on changes that matter for families:
- Eligibility criteria changes (age ranges, requirements, income thresholds)
- Funding amount changes
- Application process changes
- Deadline changes
- Program name or structure changes
- New programs or discontinued programs
- URL changes

IGNORE:
- Minor wording changes that don't affect meaning
- Layout or formatting differences
- Navigation or boilerplate text changes
- Seasonal messaging or banner updates

For first-scan programs (no previous data to compare), just confirm the scraped content aligns with our stored data.

Respond with valid JSON only. No markdown fences.`;

  const userPrompt = `Compare the scraped content from official government pages against our current stored data for these programs. Report any meaningful changes.

${changedPrograms
  .map(
    (p) => `
--- PROGRAM: ${p.name} (${p.id}) ---
Official URL: ${p.officialUrl}
First scan: ${p.isFirstScan}

OUR CURRENT DATA:
${JSON.stringify(p.currentData, null, 2)}

SCRAPED CONTENT FROM OFFICIAL PAGE:
${p.extractedContent}
`,
  )
  .join("\n")}

Respond with this exact JSON structure:
{
  "findings": [
    {
      "programId": "program-id",
      "programName": "Program Name",
      "changeType": "eligibility|funding|process|deadline|structure|url|none",
      "severity": "critical|important|minor|none",
      "summary": "One-line description of the change",
      "details": "What specifically changed and how it affects families",
      "currentValue": "What we currently show",
      "newValue": "What the official source now says",
      "recommendation": "update|verify|ignore",
      "confidence": "high|medium|low"
    }
  ],
  "noChangesPrograms": ["list of program IDs with no meaningful changes"]
}`;

  try {
    console.log(
      `  Calling Claude API (${GUARDRAILS.ANALYSIS_MODEL}) for ${changedPrograms.length} program(s)...`,
    );

    const response = await client.messages.create({
      model: GUARDRAILS.ANALYSIS_MODEL,
      max_tokens: GUARDRAILS.MAX_OUTPUT_TOKENS,
      messages: [{ role: "user", content: userPrompt }],
      system: systemPrompt,
    });

    const tokensUsed = (response.usage?.input_tokens || 0) + (response.usage?.output_tokens || 0);

    console.log(
      `  API response: ${response.usage?.input_tokens || "?"} input + ${response.usage?.output_tokens || "?"} output = ${tokensUsed} tokens`,
    );

    // Parse response
    const text = response.content[0]?.text || "{}";
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Try to extract JSON from response if wrapped in markdown
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : { findings: [] };
    }

    return {
      findings: parsed.findings || [],
      noChangesPrograms: parsed.noChangesPrograms || [],
      tokensUsed,
      skippedDueToBudget: false,
    };
  } catch (err) {
    console.error(`  ✗ Claude API error: ${err.message}`);
    return {
      findings: [],
      tokensUsed: 0,
      skippedDueToBudget: false,
      error: err.message,
    };
  }
}
