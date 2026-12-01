import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import type { DatabaseSync } from "node:sqlite";
import { retrieve, selectHigh, type RetrieveOptions } from "../retrieval/retrieve.js";
import { BENCHMARK_TASKS, type BenchmarkCategory, type BenchmarkTask } from "./dataset.js";

export interface TaskScore {
  task: string;
  category: BenchmarkCategory;
  expected: string[];
  retrievedFiles: string[];
  highFiles: string[];
  hits: string[];
  hitAt1: number;
  recallAt5: number;
  recall: number; // Recall@10
  precisionAt5: number;
  precisionAt10: number;
  apAt10: number;
  irrelevantRatio: number;
  ndcg: number;
  mrr: number;
  latencyMs: number;
  baselineChars: number;
  optimizedChars: number;
  contextReduction: number;
}

export interface CategorySummary {
  count: number;
  hitAt1: number;
  recallAt5: number;
  recallAt10: number;
  mrr: number;
  ndcg: number;
}

export interface LatencySummary {
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  totalMs: number;
  qps: number;
}

export interface BenchmarkSummary {
  tasks: TaskScore[];
  avgHitAt1: number;
  avgRecallAt5: number;
  avgRecall: number; // Recall@10
  avgPrecisionAt5: number;
  avgPrecisionAt10: number;
  avgMapAt10: number;
  avgIrrelevant: number;
  avgReduction: number;
  avgNdcg: number;
  avgMrr: number;
  recallAtThreshold: number;
  byCategory: Partial<Record<BenchmarkCategory, CategorySummary>>;
  latency: LatencySummary;
}

function fileChars(repoRoot: string, rel: string): number {
  try {
    return fs.readFileSync(path.join(repoRoot, rel), "utf8").length;
  } catch {
    return 0;
  }
}

/** Hit@K: 1 bila minimal satu ground truth muncul pada top-K, selainnya 0. */
export function computeHitAtK(retrieved: string[], expected: string[], k: number): number {
  if (expected.length === 0) return 1;
  const set = new Set(expected);
  return retrieved.slice(0, k).some((f) => set.has(f)) ? 1 : 0;
}

/** Recall@K: proporsi ground truth yang muncul dalam top-K. */
export function computeRecallAtK(retrieved: string[], expected: string[], k: number): number {
  if (expected.length === 0) return 1;
  const top = new Set(retrieved.slice(0, k));
  const hitCount = expected.filter((e) => top.has(e)).length;
  return hitCount / expected.length;
}

/** Precision@K: proporsi top-K hasil yang benar-benar relevan. */
export function computePrecisionAtK(retrieved: string[], expected: string[], k: number): number {
  const top = retrieved.slice(0, k);
  if (top.length === 0) return 0;
  const set = new Set(expected);
  return top.filter((f) => set.has(f)).length / top.length;
}

/** Average Precision@K (untuk MAP@K). */
export function computeApAtK(retrieved: string[], expected: string[], k: number): number {
  if (expected.length === 0) return 1;
  const set = new Set(expected);
  const top = retrieved.slice(0, k);
  let hits = 0;
  let sumPrec = 0;
  for (let i = 0; i < top.length; i++) {
    if (set.has(top[i])) {
      hits++;
      sumPrec += hits / (i + 1);
    }
  }
  const denom = Math.min(expected.length, k);
  return denom > 0 ? sumPrec / denom : 0;
}

/** Reciprocal rank relevan pertama dalam `retrieved` (1-indexed); 0 bila tak ditemukan. */
export function computeMrr(retrieved: string[], expected: string[]): number {
  if (expected.length === 0) return 1;
  const set = new Set(expected);
  for (let i = 0; i < retrieved.length; i++) {
    if (set.has(retrieved[i])) return 1 / (i + 1);
  }
  return 0;
}

/** nDCG biner atas peringkat `retrieved` terhadap ground truth `expected`. */
export function computeNdcg(retrieved: string[], expected: string[]): number {
  if (expected.length === 0) return 1;
  const set = new Set(expected);
  let dcg = 0;
  for (let i = 0; i < retrieved.length; i++) {
    if (set.has(retrieved[i])) dcg += 1 / Math.log2(i + 2);
  }
  const idealLen = Math.min(expected.length, retrieved.length);
  let idcg = 0;
  for (let i = 0; i < idealLen; i++) idcg += 1 / Math.log2(i + 2);
  return idcg > 0 ? dcg / idcg : 0;
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

// Baseline (§18.2): agent tanpa ScopeCairn membaca file penuh yang akhirnya
// relevan + ~2x eksplorasi buta. Optimized: excerpt per simbol top.
export function runBenchmark(
  db: DatabaseSync,
  repoRoot: string,
  opts?: RetrieveOptions,
  dataset: BenchmarkTask[] = BENCHMARK_TASKS
): BenchmarkSummary {
  const tasks: TaskScore[] = [];
  for (const t of dataset) {
    const t0 = performance.now();
    const res = retrieve(db, repoRoot, t.task, opts);
    const latencyMs = performance.now() - t0;

    // Recall@10: seluruh konteks yang diterima agent (ambang hi+med ≥ 0.15, max 10 file).
    const files: string[] = [];
    const high = [...new Set(selectHigh(res.ranked).map((r) => r.file))];
    for (const r of res.ranked) {
      if (r.score < 0.15) break;
      if (!files.includes(r.file)) files.push(r.file);
      if (files.length >= 10) break;
    }
    const firstRead = high.length > 0 ? high : files.slice(0, 3);
    const hits = t.expected.filter((e) => files.includes(e));
    const recall = computeRecallAtK(files, t.expected, 10);
    const highHits = t.expected.filter((e) => firstRead.includes(e));
    const irrelevantRatio =
      firstRead.length > 0 ? (firstRead.length - highHits.length) / firstRead.length : 0;

    const baselineChars =
      t.expected.reduce((a, f) => a + fileChars(repoRoot, f), 0) * 2;
    const optimizedChars = Math.max(1, res.ranked.slice(0, 8).length * 1200);
    const contextReduction =
      baselineChars > 0 ? Math.max(0, 1 - optimizedChars / baselineChars) : 0;

    tasks.push({
      task: t.task,
      category: t.category,
      expected: t.expected,
      retrievedFiles: files,
      highFiles: firstRead,
      hits,
      hitAt1: computeHitAtK(files, t.expected, 1),
      recallAt5: computeRecallAtK(files, t.expected, 5),
      recall,
      precisionAt5: computePrecisionAtK(files, t.expected, 5),
      precisionAt10: computePrecisionAtK(files, t.expected, 10),
      apAt10: computeApAtK(files, t.expected, 10),
      irrelevantRatio,
      ndcg: computeNdcg(files, t.expected),
      mrr: computeMrr(files, t.expected),
      latencyMs,
      baselineChars,
      optimizedChars,
      contextReduction,
    });
  }
  const avg = (xs: number[]): number =>
    xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;

  const byCategory: Partial<Record<BenchmarkCategory, CategorySummary>> = {};
  const cats = [...new Set(tasks.map((t) => t.category))];
  for (const c of cats) {
    const sub = tasks.filter((t) => t.category === c);
    byCategory[c] = {
      count: sub.length,
      hitAt1: avg(sub.map((t) => t.hitAt1)),
      recallAt5: avg(sub.map((t) => t.recallAt5)),
      recallAt10: avg(sub.map((t) => t.recall)),
      mrr: avg(sub.map((t) => t.mrr)),
      ndcg: avg(sub.map((t) => t.ndcg)),
    };
  }

  const latencies = tasks.map((t) => t.latencyMs);
  const totalMs = latencies.reduce((a, b) => a + b, 0);

  return {
    tasks,
    avgHitAt1: avg(tasks.map((t) => t.hitAt1)),
    avgRecallAt5: avg(tasks.map((t) => t.recallAt5)),
    avgRecall: avg(tasks.map((t) => t.recall)),
    avgPrecisionAt5: avg(tasks.map((t) => t.precisionAt5)),
    avgPrecisionAt10: avg(tasks.map((t) => t.precisionAt10)),
    avgMapAt10: avg(tasks.map((t) => t.apAt10)),
    avgIrrelevant: avg(tasks.map((t) => t.irrelevantRatio)),
    avgReduction: avg(tasks.map((t) => t.contextReduction)),
    avgNdcg: avg(tasks.map((t) => t.ndcg)),
    avgMrr: avg(tasks.map((t) => t.mrr)),
    recallAtThreshold:
      tasks.length > 0 ? tasks.filter((t) => t.recall >= 0.5).length / tasks.length : 0,
    byCategory,
    latency: {
      avgMs: avg(latencies),
      p50Ms: percentile(latencies, 50),
      p95Ms: percentile(latencies, 95),
      p99Ms: percentile(latencies, 99),
      totalMs,
      qps: totalMs > 0 ? (tasks.length / totalMs) * 1000 : 0,
    },
  };
}

export interface TuneResult {
  weights: { wSeed: number; wProximity: number; wCentrality: number };
  avgRecall: number;
  avgIrrelevant: number;
  avgNdcg: number;
  avgMrr: number;
}

// Grid search bobot FR-05.
export function tuneWeights(
  db: DatabaseSync,
  repoRoot: string
): { best: TuneResult; baseline: TuneResult; tried: number } {
  const base: TuneResult = {
    weights: { wSeed: 0.3, wProximity: 0.35, wCentrality: 0.15 },
    avgRecall: 0,
    avgIrrelevant: 0,
    avgNdcg: 0,
    avgMrr: 0,
  };
  const baseSum = runBenchmark(db, repoRoot, { weights: base.weights });
  base.avgRecall = baseSum.avgRecall;
  base.avgIrrelevant = baseSum.avgIrrelevant;
  base.avgNdcg = baseSum.avgNdcg;
  base.avgMrr = baseSum.avgMrr;

  let best = base;
  let tried = 0;
  for (const wSeed of [0.2, 0.3, 0.4, 0.5]) {
    for (const wProximity of [0.25, 0.35, 0.45]) {
      for (const wCentrality of [0.1, 0.15, 0.2]) {
        tried++;
        const s = runBenchmark(db, repoRoot, {
          weights: { wSeed, wProximity, wCentrality },
        });
        const better =
          s.avgRecall > best.avgRecall ||
          (s.avgRecall === best.avgRecall && s.avgIrrelevant < best.avgIrrelevant);
        if (better) {
          best = {
            weights: { wSeed, wProximity, wCentrality },
            avgRecall: s.avgRecall,
            avgIrrelevant: s.avgIrrelevant,
            avgNdcg: s.avgNdcg,
            avgMrr: s.avgMrr,
          };
        }
      }
    }
  }
  return { best, baseline: base, tried };
}
