import { runHistoryBenchmark, type HistoryBenchmark } from "../benchmark/history.js";
import { runLongMemBenchmark, type LongMemBenchmarkSummary } from "../benchmark/longmem.js";
import { benchmarkReport, suiteReport } from "../benchmark/report.js";
import {
  runBenchmark,
  tuneWeights,
  type BenchmarkSummary,
  type TuneResult,
} from "../benchmark/run.js";
import {
  runImpactBenchmark,
  runSafetyGuardBenchmark,
  type GuardBenchmarkSummary,
  type ImpactBenchmarkSummary,
} from "../benchmark/suites.js";
import { openDb } from "../db.js";
import { refreshIndex } from "../refresh.js";
import { gitSignalsFor } from "../retrieval/git.js";
import { skipRefresh } from "./opts.js";

export type BenchmarkSuiteName = "all" | "retrieval" | "longmem" | "history" | "impact" | "guard";

const VALID_SUITES = new Set<BenchmarkSuiteName>([
  "all",
  "retrieval",
  "longmem",
  "history",
  "impact",
  "guard",
]);

export interface BenchmarkCommandOptions {
  tune?: boolean;
  noRefresh?: boolean;
  refresh?: boolean;
  suite?: string;
  json?: boolean;
}

// Benchmark & kalibrasi (PRD §18) multi-suite: code retrieval (n=50),
// LongMemEval-S (n=50), blast radius / impact, DevSecOps safety guard, dan history LOO.
export async function cmdBenchmark(
  repoRoot: string,
  opts: BenchmarkCommandOptions = {}
): Promise<void> {
  const rawSuite = (opts.suite ?? "all").toLowerCase();
  if (!VALID_SUITES.has(rawSuite as BenchmarkSuiteName)) {
    console.error(
      `Invalid benchmark suite "${opts.suite}". Valid: all, retrieval, longmem, history, impact, guard.`
    );
    process.exitCode = 1;
    return;
  }
  const suite = rawSuite as BenchmarkSuiteName;
  const needsDb =
    suite === "all" || suite === "retrieval" || suite === "history" || suite === "impact";

  let gitAvailable = false;
  let retrieval: BenchmarkSummary | undefined;
  let tune: { best: TuneResult; baseline: TuneResult; tried: number } | null = null;
  let history: HistoryBenchmark | null = null;
  let impact: ImpactBenchmarkSummary | null = null;
  let longmem: LongMemBenchmarkSummary | null = null;
  let guard: GuardBenchmarkSummary | null = null;

  if (needsDb) {
    if (!skipRefresh(opts)) await refreshIndex(repoRoot);
    const db = openDb(repoRoot);
    try {
      const fileCount = (db.prepare(`SELECT COUNT(*) AS n FROM files`).get() as { n: number }).n;
      if (fileCount === 0) {
        if (suite !== "all") {
          const msg = "Index kosong. Jalankan `scopecairn scan` dulu.";
          console.log(opts.json ? JSON.stringify({ error: msg }, null, 2) : msg);
          return;
        }
      } else {
        gitAvailable = gitSignalsFor(db, repoRoot, []).available;
        if (suite === "all" || suite === "retrieval") {
          retrieval = runBenchmark(db, repoRoot);
          tune = opts.tune ? tuneWeights(db, repoRoot) : null;
        }
        if (suite === "all" || suite === "history") {
          try {
            history = runHistoryBenchmark(db);
          } catch {
            // best-effort
          }
        }
        if (suite === "all" || suite === "impact") {
          impact = runImpactBenchmark(db);
        }
      }
    } finally {
      db.close();
    }
  }

  if (suite === "all" || suite === "longmem") {
    longmem = await runLongMemBenchmark();
  }
  if (suite === "all" || suite === "guard") {
    guard = runSafetyGuardBenchmark();
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          suite,
          gitAvailable,
          retrieval: retrieval ?? null,
          tune,
          longmem,
          impact,
          guard,
          history,
        },
        null,
        2
      )
    );
    return;
  }

  if (retrieval) {
    console.log(benchmarkReport(retrieval, tune, gitAvailable, { longmem, impact, guard, history }));
    return;
  }

  console.log(
    suiteReport({
      suite,
      gitAvailable,
      extras: { longmem, impact, guard, history },
    })
  );
}
