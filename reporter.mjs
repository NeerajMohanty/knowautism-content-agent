/**
 * Content Monitor Agent — Reporter
 *
 * Creates GitHub issues with findings from the analyzer.
 * Groups all findings into a single well-formatted issue.
 * Uses GitHub API via fetch (no extra dependency needed).
 */

const GITHUB_API = "https://api.github.com";

/**
 * Create a GitHub issue with the content monitoring findings.
 *
 * Requires environment variables:
 * - GITHUB_TOKEN: Personal access token or GitHub Actions token
 * - GITHUB_REPOSITORY: owner/repo format (auto-set in GitHub Actions)
 *
 * @param {Object} report - Full report from orchestrator
 * @returns {{ issueUrl: string } | null}
 */
export async function createGitHubIssue(report) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;

  if (!token || !repo) {
    console.log(
      "  ⚠ GITHUB_TOKEN or GITHUB_REPOSITORY not set. Printing report to stdout instead.\n",
    );
    console.log(formatIssueBody(report));
    return null;
  }

  const actionableFindings = report.findings.filter(
    (f) => f.recommendation !== "ignore" && f.changeType !== "none",
  );

  // Don't create an issue if there's nothing to report
  if (actionableFindings.length === 0 && report.errors.length === 0) {
    console.log("  ✓ No actionable findings. Skipping issue creation.");
    return null;
  }

  const title = buildTitle(actionableFindings, report.errors);
  const body = formatIssueBody(report);
  const labels = buildLabels(actionableFindings);

  try {
    const response = await fetch(`${GITHUB_API}/repos/${repo}/issues`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github.v3+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title, body, labels }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`GitHub API ${response.status}: ${error}`);
    }

    const issue = await response.json();
    console.log(`  ✓ Created issue: ${issue.html_url}`);
    return { issueUrl: issue.html_url };
  } catch (err) {
    console.error(`  ✗ Failed to create issue: ${err.message}`);
    // Fall back to stdout
    console.log("\n--- REPORT (stdout fallback) ---\n");
    console.log(formatIssueBody(report));
    return null;
  }
}

// ─── Formatting helpers ──────────────────────────────────────────────

function buildTitle(findings, errors) {
  const date = new Date().toISOString().split("T")[0];
  if (findings.length === 0 && errors.length > 0) {
    return `[Content Monitor] ${date} — ${errors.length} source(s) unreachable`;
  }
  const critical = findings.filter((f) => f.severity === "critical").length;
  if (critical > 0) {
    return `[Content Monitor] ${date} — ${critical} critical change(s) detected`;
  }
  return `[Content Monitor] ${date} — ${findings.length} change(s) detected`;
}

function buildLabels(findings) {
  const labels = ["content-monitor", "automated"];
  if (findings.some((f) => f.severity === "critical")) {
    labels.push("priority:high");
  }
  return labels;
}

function formatIssueBody(report) {
  const lines = [];

  lines.push("## Content Monitor Report");
  lines.push("");
  lines.push(`**Run date:** ${report.runDate}`);
  lines.push(`**Programs checked:** ${report.totalPrograms}`);
  lines.push(`**Unchanged (skipped):** ${report.unchangedCount}`);
  lines.push(`**Content changes detected:** ${report.changedCount}`);
  lines.push(`**API tokens used:** ${report.tokensUsed}`);
  lines.push("");

  // ─── Findings ──────────────────────────────────────────────────
  const actionable = report.findings.filter(
    (f) => f.recommendation !== "ignore" && f.changeType !== "none",
  );

  if (actionable.length > 0) {
    lines.push("## Changes Found");
    lines.push("");

    // Group by severity
    const critical = actionable.filter((f) => f.severity === "critical");
    const important = actionable.filter((f) => f.severity === "important");
    const minor = actionable.filter((f) => f.severity === "minor");

    if (critical.length > 0) {
      lines.push("### 🔴 Critical Changes");
      lines.push("");
      for (const f of critical) {
        formatFinding(lines, f);
      }
    }

    if (important.length > 0) {
      lines.push("### 🟡 Important Changes");
      lines.push("");
      for (const f of important) {
        formatFinding(lines, f);
      }
    }

    if (minor.length > 0) {
      lines.push("### 🔵 Minor Changes");
      lines.push("");
      for (const f of minor) {
        formatFinding(lines, f);
      }
    }
  } else {
    lines.push("## No Content Changes Detected");
    lines.push("");
    lines.push("All program pages match our current data. No updates needed.");
    lines.push("");
  }

  // ─── Errors ────────────────────────────────────────────────────
  if (report.errors.length > 0) {
    lines.push("## Fetch Errors");
    lines.push("");
    lines.push("These sources could not be reached. They may need manual checking:");
    lines.push("");
    for (const err of report.errors) {
      lines.push(`- **${err.programName}**: ${err.error}`);
      lines.push(`  URL: ${err.url}`);
    }
    lines.push("");
  }

  // ─── Budget warning ────────────────────────────────────────────
  if (report.skippedDueToBudget) {
    lines.push("## Budget Warning");
    lines.push("");
    lines.push(
      "Some programs were skipped because the token budget was exceeded. Consider running again or increasing the budget.",
    );
    lines.push("");
  }

  // ─── Footer ────────────────────────────────────────────────────
  lines.push("---");
  lines.push(
    "*This issue was created automatically by the [KnowAutism Content Monitor Agent](../agents/content-monitor/). Review the changes above and update `programs.json` if needed.*",
  );

  return lines.join("\n");
}

function formatFinding(lines, f) {
  lines.push(`#### ${f.programName} — ${f.summary}`);
  lines.push("");
  lines.push(`- **Change type:** ${f.changeType}`);
  lines.push(`- **Confidence:** ${f.confidence}`);
  lines.push(`- **Recommendation:** ${f.recommendation}`);
  if (f.currentValue) {
    lines.push(`- **Currently showing:** ${f.currentValue}`);
  }
  if (f.newValue) {
    lines.push(`- **Official source now says:** ${f.newValue}`);
  }
  if (f.details) {
    lines.push(`- **Details:** ${f.details}`);
  }
  lines.push("");
}
