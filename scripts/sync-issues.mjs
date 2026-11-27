#!/usr/bin/env node
// Opens or refreshes one GitHub issue per confirmed finding, keyed by the finding fingerprint.
// Usage: sync-issues.mjs <findings.json> [issues-out.json]
// Env: GITHUB_TOKEN (issues: write), GITHUB_REPOSITORY, GITHUB_API_URL, GITHUB_SERVER_URL, GITHUB_RUN_ID.
// An open issue gets its body refreshed; a closed-as-completed issue is reopened (regression);
// a closed-as-not-planned issue is left alone.
// issues-out.json maps each open tracking issue's finding fingerprint to its issue number, so
// the fix-pr job can link the PR to the issues it fixes.
import { writeFileSync } from "node:fs";
import { loadFindings } from "./findings-lib.mjs";

const LABEL = "security-pipeline";
const MARKER = /<!-- security-pipeline:fingerprint=([0-9a-f]+) -->/;

const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL = "https://api.github.com", GITHUB_SERVER_URL = "https://github.com", GITHUB_RUN_ID } = process.env;
if (!GITHUB_TOKEN || !GITHUB_REPOSITORY) {
  console.error("GITHUB_TOKEN and GITHUB_REPOSITORY are required");
  process.exit(2);
}
const runUrl = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;

async function api(method, path, body) {
  const res = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok && !(method === "POST" && path === "/labels" && res.status === 422)) {
    throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  }
  return res.status === 204 ? null : res.json();
}

function issueBody(f) {
  return [
    `<!-- security-pipeline:fingerprint=${f.fingerprint} -->`,
    `**Severity:** ${f.severity}  `,
    `**CWE:** ${f.cwe || "n/a"}  `,
    `**Location:** \`${f.path}:${f.line}\`  `,
    `**Last seen:** ${runUrl}`,
    "",
    "### Description",
    f.description || "",
    "",
    "### Evidence",
    f.evidence || "",
    "",
    "### Remediation",
    f.remediation || "",
  ].join("\n");
}

const confirmed = loadFindings(process.argv[2] ?? "artifacts/findings.json").filter((f) => f.status === "confirmed");

await api("POST", "/labels", { name: LABEL, color: "b60205", description: "Opened by eovidiu/security-pipeline" });

const existing = new Map();
for (let page = 1; ; page++) {
  const batch = await api("GET", `/issues?labels=${LABEL}&state=all&per_page=100&page=${page}`);
  for (const issue of batch) {
    const m = MARKER.exec(issue.body ?? "");
    if (m && !issue.pull_request) existing.set(m[1], issue);
  }
  if (batch.length < 100) break;
}

const tracked = {};
for (const f of confirmed) {
  const title = `[security/${f.severity}] ${f.title}`;
  const issue = existing.get(f.fingerprint);
  if (!issue) {
    const created = await api("POST", "/issues", { title, body: issueBody(f), labels: [LABEL] });
    tracked[f.fingerprint] = created.number;
    console.log(`opened #${created.number}: ${title}`);
  } else if (issue.state === "open") {
    await api("PATCH", `/issues/${issue.number}`, { title, body: issueBody(f) });
    tracked[f.fingerprint] = issue.number;
    console.log(`refreshed #${issue.number}: ${title}`);
  } else if (issue.state_reason === "not_planned") {
    console.log(`skipped #${issue.number} (closed as not planned): ${title}`);
  } else {
    await api("PATCH", `/issues/${issue.number}`, { title, body: issueBody(f), state: "open" });
    await api("POST", `/issues/${issue.number}/comments`, { body: `Found again in ${runUrl}; reopening.` });
    tracked[f.fingerprint] = issue.number;
    console.log(`reopened #${issue.number}: ${title}`);
  }
}

if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(tracked, null, 2));
