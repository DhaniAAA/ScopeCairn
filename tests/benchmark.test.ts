import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { BENCHMARK_TASKS, type BenchmarkCategory } from "../src/benchmark/dataset.js";
import { runLongMemBenchmark } from "../src/benchmark/longmem.js";
import { benchmarkReport, suiteReport } from "../src/benchmark/report.js";
import {
  computeApAtK,
  computeHitAtK,
  computeMrr,
  computeNdcg,
  computePrecisionAtK,
  computeRecallAtK,
  percentile,
  runBenchmark,
} from "../src/benchmark/run.js";
import { runImpactBenchmark, runSafetyGuardBenchmark } from "../src/benchmark/suites.js";
import { cmdBenchmark } from "../src/commands/benchmark.js";
import { openDb } from "../src/db.js";

test("BENCHMARK_TASKS has 100 tasks across all 5 categories with valid files", () => {
  assert.equal(BENCHMARK_TASKS.length, 100);
  const categories = new Set<BenchmarkCategory>(BENCHMARK_TASKS.map((t) => t.category));
  assert.deepEqual(
    [...categories].sort(),
    ["config_adapter", "direct", "multihop", "typo", "vocab_mismatch"]
  );
  for (const t of BENCHMARK_TASKS) {
    assert.ok(t.expected.length > 0, `Task "${t.task}" should have expected files`);
    for (const rel of t.expected) {
      assert.ok(
        fs.existsSync(path.join(process.cwd(), rel)),
        `Expected benchmark file missing: ${rel}`
      );
    }
  }
});

test("IR metrics: Hit@K, Recall@K, Precision@K, AP@K, MRR, nDCG, percentile", () => {
  const retrieved = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"];
  const expected = ["b.ts", "d.ts"];

  assert.equal(computeHitAtK(retrieved, expected, 1), 0);
  assert.equal(computeHitAtK(retrieved, expected, 2), 1);
  assert.equal(computeRecallAtK(retrieved, expected, 2), 0.5);
  assert.equal(computeRecallAtK(retrieved, expected, 5), 1);
  assert.equal(computePrecisionAtK(retrieved, expected, 2), 0.5);
  assert.equal(computePrecisionAtK(retrieved, expected, 5), 0.4);
  assert.equal(computeMrr(retrieved, expected), 0.5);
  // AP@5: hits at rank 2 (1/2 = 0.5) and rank 4 (2/4 = 0.5) -> avg = 0.5
  assert.equal(computeApAtK(retrieved, expected, 5), 0.5);
  assert.ok(computeNdcg(retrieved, expected) > 0.6);
  assert.equal(computeNdcg(["x.ts"], expected), 0);
  assert.equal(computeMrr(["x.ts"], expected), 0);

  assert.equal(percentile([10, 20, 30, 40, 50], 50), 30);
  assert.equal(percentile([10, 20, 30, 40, 50], 95), 50);
  assert.equal(percentile([], 95), 0);
});

test("runLongMemBenchmark evaluates n=100 multi-session and abstention cases", async () => {
  const res = await runLongMemBenchmark();
  assert.equal(res.n, 100);
  assert.equal(res.answerableCount, 80);
  assert.equal(res.abstentionCount, 20);
  assert.equal(res.cases.length, 100);
  assert.ok(res.recallAt10 >= 0.7, `Expected LongMem Recall@10 >= 0.7, got ${res.recallAt10}`);
  assert.ok(
    res.abstentionAccuracy >= 0.8,
    `Expected LongMem abstention >= 0.8, got ${res.abstentionAccuracy}`
  );
  assert.ok(res.latency.qps > 0);
  assert.equal(res.byDimension.single_session.count, 20);
  assert.equal(res.byDimension.multi_session.count, 20);
  assert.equal(res.byDimension.temporal_update.count, 20);
  assert.equal(res.byDimension.vocab_mismatch.count, 20);
  assert.equal(res.byDimension.abstention.count, 20);
});

test("runSafetyGuardBenchmark achieves high precision and recall on security fixtures", () => {
  const guard = runSafetyGuardBenchmark();
  assert.equal(guard.totalCases, 12);
  assert.equal(guard.fp, 0);
  assert.equal(guard.fn, 0);
  assert.equal(guard.precision, 1);
  assert.equal(guard.recall, 1);
  assert.equal(guard.f1, 1);
});

test("runImpactBenchmark resolves file-level and symbol-level incoming dependents", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scopecairn-bench-impact-"));
  const db = openDb(dir);
  try {
    const fDb = Number(
      db
        .prepare(`INSERT INTO files(path, language, hash, size) VALUES ('src/db.ts', 'ts', 'h1', 10)`)
        .run().lastInsertRowid
    );
    const fScan = Number(
      db
        .prepare(
          `INSERT INTO files(path, language, hash, size) VALUES ('src/scanner.ts', 'ts', 'h2', 10)`
        )
        .run().lastInsertRowid
    );
    const sDbFile = Number(
      db
        .prepare(
          `INSERT INTO symbols(file_id, name, type, signature, start_line, end_line) VALUES (?, 'src/db.ts', 'file', '', 1, 10)`
        )
        .run(fDb).lastInsertRowid
    );
    const sScanFile = Number(
      db
        .prepare(
          `INSERT INTO symbols(file_id, name, type, signature, start_line, end_line) VALUES (?, 'src/scanner.ts', 'file', '', 1, 10)`
        )
        .run(fScan).lastInsertRowid
    );
    db.prepare(
      `INSERT INTO relationships(source_id, target_id, relationship_type, confidence) VALUES (?, ?, 'IMPORTS', 1.0)`
    ).run(sScanFile, sDbFile);

    const impact = runImpactBenchmark(db);
    assert.equal(impact.cases.length, 5);
    const dbCase = impact.cases.find((c) => c.target === "src/db.ts");
    assert.ok(dbCase);
    assert.ok(dbCase.foundDependents.includes("src/scanner.ts"));
    assert.ok(dbCase.recall > 0);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("benchmarkReport and suiteReport render markdown tables cleanly", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scopecairn-bench-report-"));
  const db = openDb(dir);
  try {
    const summary = runBenchmark(db, dir, undefined, BENCHMARK_TASKS.slice(0, 2));
    const guard = runSafetyGuardBenchmark();
    const md = benchmarkReport(summary, null, true, { guard });
    assert.ok(md.includes("Suite 1 — Code Retrieval (n=2)"));
    assert.ok(md.includes("Suite 4 — DevSecOps Safety Guard (n=12)"));
    assert.ok(md.includes("Hit@1"));
    assert.ok(md.includes("MAP@10"));

    const guardOnly = suiteReport({ suite: "guard", extras: { guard } });
    assert.ok(guardOnly.includes("# ScopeCairn Benchmark (suite: guard)"));
    assert.ok(guardOnly.includes("100.0%"));
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("cmdBenchmark supports --suite guard --json and rejects unknown suites", async () => {
  const logs: string[] = [];
  const origLog = console.log;
  const origErr = console.error;
  const prevExit = process.exitCode;
  console.log = (msg?: unknown) => logs.push(String(msg ?? ""));
  console.error = (msg?: unknown) => logs.push(String(msg ?? ""));
  try {
    await cmdBenchmark(process.cwd(), { suite: "guard", json: true, noRefresh: true });
    const parsed = JSON.parse(logs[0]) as { suite: string; guard: { f1: number } };
    assert.equal(parsed.suite, "guard");
    assert.equal(parsed.guard.f1, 1);

    logs.length = 0;
    await cmdBenchmark(process.cwd(), { suite: "unknown_suite", noRefresh: true });
    assert.equal(process.exitCode, 1);
    assert.ok(logs[0]?.includes("Invalid benchmark suite"));
  } finally {
    console.log = origLog;
    console.error = origErr;
    process.exitCode = prevExit;
  }
});
