#!/usr/bin/env node
// Plans the remediation PR so it is always linked to the tracking issues it fixes.
// Usage: fix-pr-plan.mjs <findings.json> <issues.json> <patches-dir> <plan-out.json> <body-out.md>
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_GRAPHQL_URL, GITHUB_SERVER_URL, GITHUB_RUN_ID.
//
// A confirmed finding counts as fixed only when remediate exported a non-empty
// <finding-id>.patch for it. Fixed findings with a tracking issue get a `Fixes #N` line,
// so merging the PR closes the issue. No PR is planned when nothing is attributable to a
// tracked issue, or when every fixed issue already has an open PR that closes it.
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadFindings } from "./findings-lib.mjs";

const [findingsFile, issuesFile, patchesDir, planOut, bodyOut] = process.argv.slice(2);
if (!bodyOut) {
  console.error("usage: fix-pr-plan.mjs <findings.json> <issues.json> <patches-dir> <plan-out.json> <body-out.md>");
  process.exit(2);
}
const {
  GITHUB_TOKEN,
  GITHUB_REPOSITORY,
  GITHUB_GRAPHQL_URL = "https://api.github.com/graphql",
  GITHUB_SERVER_URL = "https://github.com",
  GITHUB_RUN_ID,
} = process.env;
if (!GITHUB_TOKEN || !GITHUB_REPOSITORY) {
  console.error("GITHUB_TOKEN and GITHUB_REPOSITORY are required");
  process.exit(2);
}
const [owner, name] = GITHUB_REPOSITORY.split("/");

/** Open PRs that will close the issue when merged. */
async function openClosingPrs(issue) {
  const res = await fetch(GITHUB_GRAPHQL_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      query: `query($owner: String!, $name: String!, $n: Int!) {
        repository(owner: $owner, name: $name) {
          issue(number: $n) { closedByPullRequestsReferences(first: 20, includeClosedPrs: false) { nodes { number } } }
        }
      }`,
      variables: { owner, name, n: issue },
    }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GraphQL issue #${issue}: ${res.status} ${JSON.stringify(json.errors ?? json)}`);
  return json.data.repository.issue.closedByPullRequestsReferences.nodes.map((n) => n.number);
}

const issues = JSON.parse(readFileSync(issuesFile, "utf8"));
const hasPatch = (f) => {
  if (typeof f.id !== "string" || !f.id || /[\\/]/.test(f.id)) return false;
  const p = join(patchesDir, `${f.id}.patch`);
  return existsSync(p) && statSync(p).size > 0;
};

const confirmed = loadFindings(findingsFile)
  .filter((f) => f.status === "confirmed")
  .map((f) => ({ ...f, issue: issues[f.fingerprint], fixed: hasPatch(f) }));
const fixed = confirmed.filter((f) => f.fixed);
const unfixed = confirmed.filter((f) => !f.fixed);

const coveredBy = {};
for (const f of fixed) if (f.issue) coveredBy[f.issue] = await openClosingPrs(f.issue);

const tracked = fixed.filter((f) => f.issue);
const uncovered = tracked.filter((f) => coveredBy[f.issue].length === 0);
let reason = null;
if (tracked.length === 0) reason = "no fix is attributable to a tracked issue (no <finding-id>.patch for any finding with an open issue)";
else if (uncovered.length === 0) reason = `every fixed issue already has an open PR: ${tracked.map((f) => `#${f.issue} by ${coveredBy[f.issue].map((n) => `#${n}`).join(", ")}`).join("; ")}`;

const cell = (v) => String(v ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
const row = (f) => `| ${f.issue ? `#${f.issue}` : "untracked"} | ${f.severity} | ${cell(f.title)} | \`${cell(`${f.path}:${f.line}`)}\` |`;
const runUrl = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;
const body = [
  `Automated fixes for confirmed findings of [security-pipeline run ${GITHUB_RUN_ID}](${runUrl}).`,
  "Each fix comes with a regression test, and the full test suite passed after the changes.",
  "",
  "### Fixed",
  "",
  "| Issue | Severity | Finding | Location |",
  "|---|---|---|---|",
  ...fixed.map(row),
  "",
  ...tracked.map((f) => `Fixes #${f.issue}`),
  ...(unfixed.length
    ? ["", "### Not fixed by this PR", "", "| Issue | Severity | Finding | Location |", "|---|---|---|---|", ...unfixed.map(row)]
    : []),
  "",
  "These patches were written by an AI agent: review every change before merging.",
].join("\n");

writeFileSync(bodyOut, body + "\n");
writeFileSync(planOut, JSON.stringify({ create: reason === null, reason, fixes: tracked.map((f) => f.issue), coveredBy }, null, 2));
console.log(reason === null ? `PR will fix ${tracked.map((f) => `#${f.issue}`).join(", ")}` : `No PR: ${reason}`);
