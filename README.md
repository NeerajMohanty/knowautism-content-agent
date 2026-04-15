# KnowAutism Content Monitor Agent

A multi-agent content monitoring system that automatically detects changes to Ontario autism program information on official government websites and reports them for human review.

Built for [KnowAutism.ca](https://knowautism.ca) — a public guidance website helping Ontario families navigate autism funding programs.

## Why this exists

Ontario's autism funding programs change — eligibility criteria shift, funding amounts update, deadlines move. Families relying on KnowAutism.ca need accurate, current information. Manually checking 10+ government pages is tedious and error-prone.

This agent automates that work: it scrapes official sources, compares against our stored data, uses AI to identify meaningful changes, and creates a GitHub issue for review. **Nothing publishes without human approval.**

## Architecture

```
GitHub Actions (biweekly cron)

  ┌─────────────┐    ┌────────────┐    ┌──────────────┐
  │  Scraper     │───>│  Analyzer  │───>│  Reporter    │
  │              │    │            │    │              │
  │  Fetch URLs  │    │  Claude    │    │  GitHub      │
  │  Extract text│    │  Haiku     │    │  Issues      │
  │  Hash & diff │    │  API       │    │              │
  └─────────────┘    └────────────┘    └──────────────┘
        │                                     │
   reads programs.json               creates issue
   compares SHA-256 hashes            for your review
        │                                     │
        ▼                                     ▼
  Only changed content              You review → merge → deploy
  sent to AI (token savings)
```

## Token Guardrails

Designed to minimize API costs — most runs cost $0.00:

| Guardrail | How it works |
|-----------|-------------|
| **SHA-256 hash deduplication** | Unchanged pages skip the API call entirely |
| **HTML text extraction** | Strips nav/footer/scripts — ~10x fewer tokens than raw HTML |
| **Single batch API call** | All changed programs in one call, not N separate calls |
| **Claude Haiku** | Cheapest model for change detection |
| **30K token budget cap** | Hard limit per run, excess trimmed by program priority |
| **Priority-weighted processing** | High-impact programs (OAP Core Clinical) analyzed first |
| **Content truncation** | Max 8,000 chars per page |

**Typical cost:** $0.00/run when nothing changed. ~$0.01-0.03 when changes detected.

## Programs Monitored

Covers all 10 programs on KnowAutism.ca:

| Program | Source | Category |
|---------|--------|----------|
| OAP Core Clinical Services | ontario.ca | Provincial |
| Foundational Family Services | ontario.ca | Provincial |
| Special Services at Home (SSAH) | ontario.ca | Provincial |
| Disability Tax Credit (DTC) | canada.ca | Federal |
| Caregiver-Mediated Early Years (CMEY) | ontario.ca | Provincial |
| Entry to School Program | ontario.ca | Provincial |
| ACSD | ontario.ca | Provincial |
| Assistive Devices Program (ADP) | ontario.ca | Provincial |
| School Supports and IEP | ontario.ca | Education |
| Urgent Response Services | ontario.ca | Provincial |

## How It Works

1. **Scrape** — Fetches each program's official government URL. Extracts main content area, strips HTML to plain text.

2. **Compare** — SHA-256 hashes the extracted text and compares to stored snapshots. If the hash matches the last run, the program is skipped entirely (zero tokens spent).

3. **Analyze** — Sends only changed content to Claude Haiku along with current stored data. Asks for structured comparison: what changed in eligibility, funding, process, or deadlines.

4. **Report** — Creates a single GitHub issue with all findings, grouped by severity (critical / important / minor). You review and decide what to update.

5. **Snapshot** — Saves updated hashes so the next run knows what changed.

## Sample GitHub Issue Output

When the agent detects changes, it creates an issue like:

```
## Content Monitor Report

**Programs checked:** 10
**Unchanged (skipped):** 8
**Content changes detected:** 2
**API tokens used:** 1,847

## Changes Found

### Critical Changes

#### OAP Core Clinical Services — Funding cap increased
- **Change type:** funding
- **Confidence:** high
- **Recommendation:** update
- **Currently showing:** $65,000 max annual
- **Official source now says:** $68,000 max annual
```

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Runtime | Node.js 22 |
| AI Analysis | Claude Haiku (Anthropic API) |
| Scheduling | GitHub Actions (cron) |
| Reporting | GitHub Issues API |
| Content Extraction | Regex-based HTML parsing |
| Change Detection | SHA-256 content hashing |
| Parent App | Next.js 16, TypeScript, Tailwind CSS, Vercel |

## Setup

### Prerequisites

- Node.js 22+
- Anthropic API key
- GitHub repository with Actions enabled

### Installation

```bash
npm install
```

### Environment Variables

```bash
ANTHROPIC_API_KEY=sk-ant-...     # Required for AI analysis
GITHUB_TOKEN=ghp_...             # Auto-provided in GitHub Actions
GITHUB_REPOSITORY=owner/repo     # Auto-provided in GitHub Actions
```

### Usage

```bash
# Dry run — scrape only, no API calls
node index.mjs --dry-run

# Full run — scrape, analyze, create issue
node index.mjs

# Force — ignore cached hashes, re-analyze everything
node index.mjs --force
```

### GitHub Actions

The workflow runs biweekly (1st and 15th of each month). Can also be triggered manually from the Actions tab with modes: `normal`, `dry-run`, or `force`.

## File Structure

```
├── index.mjs          # Orchestrator — entry point
├── config.mjs         # Configuration, guardrails, program loading
├── scraper.mjs        # HTTP fetching, HTML extraction, hash comparison
├── analyzer.mjs       # Claude API integration with token budgeting
├── reporter.mjs       # GitHub issue creation and formatting
├── snapshots.json     # Cached content hashes (committed to repo)
└── package.json       # Dependencies
```

## Related

- **KnowAutism.ca** — The parent website this agent monitors content for
- Built with the [Anthropic API](https://docs.anthropic.com/)
