import type { DatabaseSync } from "node:sqlite";
import { findSymbols, neighbors } from "../graph.js";
import { scanUnifiedDiffForSecrets } from "../scope/secrets.js";
import { detectWeakenedTestsFromDiff } from "../scope/testGate.js";
import { isProtected } from "../scope/protected.js";

export interface ImpactBenchCase {
  target: string;
  expectedDependents: string[];
  foundDependents: string[];
  recall: number;
}

export interface ImpactBenchmarkSummary {
  cases: ImpactBenchCase[];
  avgRecall: number;
}

export interface GuardBenchmarkSummary {
  totalCases: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
  f1: number;
}

const IMPACT_CASES: Array<{ target: string; expectedDependents: string[] }> = [
  {
    target: "src/db.ts",
    expectedDependents: ["src/scanner.ts", "src/commands/context.ts", "src/commands/verify.ts", "src/commands/status.ts"],
  },
  {
    target: "src/scanner.ts",
    expectedDependents: ["src/refresh.ts", "src/commands/scan.ts", "src/commands/init.ts"],
  },
  {
    target: "src/retrieval/retrieve.ts",
    expectedDependents: ["src/commands/context.ts", "src/retrieval/contextBuilder.ts", "src/scope/taskScope.ts"],
  },
  {
    target: "src/integrate/matrix.ts",
    expectedDependents: ["src/integrate/install.ts", "src/commands/init.ts", "src/commands/doctor.ts"],
  },
  {
    target: "src/decisions.ts",
    expectedDependents: ["src/commands/decide.ts", "src/commands/context.ts"],
  },
];

/**
 * Evaluasi akurasi blast radius / dependency graph pada modul-modul inti repo.
 */
export function runImpactBenchmark(db: DatabaseSync): ImpactBenchmarkSummary {
  const cases: ImpactBenchCase[] = [];
  for (const c of IMPACT_CASES) {
    const seeds = findSymbols(db, c.target);
    const fileSym = seeds.find((s) => s.type === "file" && s.file === c.target);
    const dependents = new Set<string>();
    if (fileSym) {
      for (const e of neighbors(db, fileSym.id, 100)) {
        if (e.direction === "in" && e.other.file && e.other.file !== c.target) {
          dependents.add(e.other.file.replace(/\\/g, "/"));
        }
      }
      // Agregasi juga edge CALLS/USES masuk ke simbol di dalam file target
      try {
        const rows = db
          .prepare(
            `SELECT DISTINCT sf.path AS p
             FROM relationships r
             JOIN symbols s ON s.id = r.source_id
             JOIN files sf ON sf.id = s.file_id
             JOIN symbols t ON t.id = r.target_id
             JOIN files tf ON tf.id = t.file_id
             WHERE tf.path = ? AND sf.path != ?`
          )
          .all(c.target, c.target) as { p: string }[];
        for (const r of rows) dependents.add(r.p.replace(/\\/g, "/"));
      } catch {
        // abaikan
      }
    }
    const foundDependents = c.expectedDependents.filter((d) => dependents.has(d));
    const recall =
      c.expectedDependents.length > 0
        ? foundDependents.length / c.expectedDependents.length
        : 1;
    cases.push({
      target: c.target,
      expectedDependents: c.expectedDependents,
      foundDependents,
      recall,
    });
  }
  const avgRecall =
    cases.length > 0 ? cases.reduce((a, b) => a + b.recall, 0) / cases.length : 0;
  return { cases, avgRecall };
}

/**
 * Evaluasi presisi & recall DevSecOps Safety Guard:
 * secret scanner (true leak, placeholder, inline suppression, custom rule),
 * weakened test detector, dan protected pattern guard.
 */
export function runSafetyGuardBenchmark(): GuardBenchmarkSummary {
  const fakeGhp = "ghp_" + "1234567890abcdefghij123456";
  const fakeAws = "AKIA" + "1234567890ABCDEF";
  const fakeStripe = "sk_live_" + "abcdefghijklmnop1234";
  const fakeInternal = "corp_sec_" + "1234567890abcdef12";

  const cases: Array<{ expectedFlag: boolean; actualFlag: boolean }> = [
    // Secret leaks (expected: true)
    {
      expectedFlag: true,
      actualFlag:
        scanUnifiedDiffForSecrets(`@@ -1,1 +1,2 @@\n+const t = "${fakeGhp}";`, "src/a.ts").length > 0,
    },
    {
      expectedFlag: true,
      actualFlag:
        scanUnifiedDiffForSecrets(`@@ -1,1 +1,2 @@\n+const k = "${fakeAws}";`, "src/a.ts").length > 0,
    },
    {
      expectedFlag: true,
      actualFlag:
        scanUnifiedDiffForSecrets(`@@ -1,1 +1,2 @@\n+const s = "${fakeStripe}";`, "src/a.ts").length > 0,
    },
    {
      expectedFlag: true,
      actualFlag:
        scanUnifiedDiffForSecrets(`@@ -1,1 +1,2 @@\n+const c = "${fakeInternal}";`, "src/a.ts", {
          customRules: [{ label: "Corp Secret", pattern: /\bcorp_sec_[a-z0-9]{16,}\b/ }],
        }).length > 0,
    },
    // Secret non-leaks: placeholder, inline suppression, allowlist (expected: false)
    {
      expectedFlag: false,
      actualFlag:
        scanUnifiedDiffForSecrets(
          `@@ -1,1 +1,2 @@\n+const t = "sk-your_example_placeholder_key_123456";`,
          "src/a.ts"
        ).length > 0,
    },
    {
      expectedFlag: false,
      actualFlag:
        scanUnifiedDiffForSecrets(
          `@@ -1,1 +1,2 @@\n+const t = "${fakeGhp}"; // scopecairn:ignore-secret`,
          "src/a.ts"
        ).length > 0,
    },
    {
      expectedFlag: false,
      actualFlag:
        scanUnifiedDiffForSecrets(`@@ -1,1 +1,2 @@\n+const t = "${fakeGhp}";`, "src/a.ts", {
          allowlist: [new RegExp(fakeGhp)],
        }).length > 0,
    },
    // Weakened tests (expected: true vs false)
    {
      expectedFlag: true,
      actualFlag:
        detectWeakenedTestsFromDiff(
          `@@ -1,2 +1,2 @@\n-test("auth", () => {});\n+test.skip("auth", () => {});`,
          "tests/auth.test.ts"
        ).length > 0,
    },
    {
      expectedFlag: true,
      actualFlag:
        detectWeakenedTestsFromDiff(
          `@@ -1,2 +1,2 @@\n-assert.equal(x, 1);\n-assert.equal(y, 2);\n+assert.equal(x, 1);`,
          "tests/auth.test.ts"
        ).length > 0,
    },
    {
      expectedFlag: false,
      actualFlag:
        detectWeakenedTestsFromDiff(
          `@@ -1,1 +1,2 @@\n+assert.equal(z, 3);`,
          "tests/auth.test.ts"
        ).length > 0,
    },
    // Protected patterns (expected: true vs false)
    {
      expectedFlag: true,
      actualFlag: isProtected("package.json", ["package.json"]),
    },
    {
      expectedFlag: false,
      actualFlag: isProtected("src/cli.ts", ["package.json"]),
    },
  ];

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (const c of cases) {
    if (c.expectedFlag && c.actualFlag) tp++;
    else if (!c.expectedFlag && c.actualFlag) fp++;
    else if (c.expectedFlag && !c.actualFlag) fn++;
    else tn++;
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { totalCases: cases.length, tp, fp, fn, tn, precision, recall, f1 };
}
