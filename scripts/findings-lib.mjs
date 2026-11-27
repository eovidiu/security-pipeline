// Shared parsing for artifacts/findings.json (written by the verify stage).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const SEVERITIES = ["critical", "high", "medium", "low", "informational"];
export const STATUSES = ["confirmed", "needs_validation", "rejected"];

/** Repo-relative path: the agents see the checkout at /workspace. */
export function repoPath(file) {
  return String(file).replace(/^\/?workspace\//, "").replace(/^\.\//, "");
}

/**
 * Loads and validates findings.json, adding `path` (repo-relative) and `fingerprint`.
 * The fingerprint is stable across runs (the agent's ids are not): CWE + file, plus
 * the line only when two findings in one run share both.
 * Throws with a readable message on any malformed input.
 */
export function loadFindings(file) {
  let findings;
  try {
    findings = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`Cannot read \`${file}\`: ${err.message}`);
  }
  if (!Array.isArray(findings)) throw new Error(`\`${file}\` must be a JSON array of findings.`);

  findings.forEach((f, i) => {
    if (!f || typeof f !== "object") throw new Error(`Finding #${i} is not an object.`);
    if (!STATUSES.includes(f.status)) throw new Error(`Finding #${i} has invalid status ${JSON.stringify(f.status)}.`);
    if (!SEVERITIES.includes(f.severity)) throw new Error(`Finding #${i} has invalid severity ${JSON.stringify(f.severity)}.`);
    if (typeof f.file !== "string" || !f.file) throw new Error(`Finding #${i} has no file.`);
    f.path = repoPath(f.file);
    f.line = Number.isInteger(f.line) && f.line > 0 ? f.line : 1;
  });

  const key = (f) => `${String(f.cwe ?? "").toUpperCase()}|${f.path}`;
  const counts = new Map();
  for (const f of findings) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1);
  for (const f of findings) {
    const base = counts.get(key(f)) > 1 ? `${key(f)}|${f.line}` : key(f);
    f.fingerprint = createHash("sha256").update(base).digest("hex").slice(0, 16);
  }
  return findings;
}
