#!/usr/bin/env node
// Converts artifacts/findings.json to SARIF 2.1.0 for GitHub code scanning.
// Usage: findings-to-sarif.mjs <findings.json> <out.sarif>
// Rejected findings are dropped; needs_validation findings are reported at most as warnings.
import { writeFileSync } from "node:fs";
import { loadFindings } from "./findings-lib.mjs";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("usage: findings-to-sarif.mjs <findings.json> <out.sarif>");
  process.exit(2);
}

// GitHub maps security-severity to critical (>= 9.0), high (>= 7.0), medium (>= 4.0), low.
const SECURITY_SEVERITY = { critical: "9.5", high: "8.0", medium: "5.5", low: "3.0", informational: "0.0" };
const LEVEL = { critical: "error", high: "error", medium: "warning", low: "note", informational: "note" };

const findings = loadFindings(input).filter((f) => f.status !== "rejected");

const rules = findings.map((f) => ({
  id: f.fingerprint,
  name: f.title,
  shortDescription: { text: f.title },
  fullDescription: { text: f.description || f.title },
  help: { text: f.remediation || "", markdown: f.remediation || "" },
  properties: {
    "security-severity": SECURITY_SEVERITY[f.severity],
    tags: ["security", ...(f.cwe ? [String(f.cwe)] : [])],
  },
}));

const results = findings.map((f) => {
  const unverified = f.status === "needs_validation";
  return {
    ruleId: f.fingerprint,
    level: unverified && LEVEL[f.severity] === "error" ? "warning" : LEVEL[f.severity],
    message: {
      text: [
        `${unverified ? "[needs validation] " : ""}${f.title}`,
        f.description,
        f.evidence && `Evidence: ${f.evidence}`,
        f.remediation && `Fix: ${f.remediation}`,
      ].filter(Boolean).join("\n\n"),
    },
    locations: [{ physicalLocation: { artifactLocation: { uri: f.path }, region: { startLine: f.line } } }],
    partialFingerprints: { "securityPipeline/v1": f.fingerprint },
  };
});

const sarif = {
  $schema: "https://json.schemastore.org/sarif-2.1.0.json",
  version: "2.1.0",
  runs: [{
    tool: { driver: { name: "security-pipeline", informationUri: "https://github.com/eovidiu/security-pipeline", rules } },
    results,
  }],
};

writeFileSync(output, JSON.stringify(sarif, null, 2));
console.log(`Wrote ${results.length} result(s) to ${output}`);
