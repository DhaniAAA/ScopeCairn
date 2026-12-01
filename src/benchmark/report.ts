import type { HistoryBenchmark } from "./history.js";
import type { LongMemBenchmarkSummary, LongMemDimension } from "./longmem.js";
import type { BenchmarkSummary, TuneResult } from "./run.js";
import type { GuardBenchmarkSummary, ImpactBenchmarkSummary } from "./suites.js";

export interface BenchmarkSuiteExtras {
  history?: HistoryBenchmark | null;
  longmem?: LongMemBenchmarkSummary | null;
  impact?: ImpactBenchmarkSummary | null;
  guard?: GuardBenchmarkSummary | null;
}

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const frac = (x: number): string => x.toFixed(3);
const ms = (x: number): string => `${x.toFixed(1)}ms`;
const escCell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

const DIMENSION_LABELS: Record<LongMemDimension, string> = {
  single_session: "Single-session lookup",
  multi_session: "Multi-session synthesis",
  temporal_update: "Temporal update (latest decision)",
  vocab_mismatch: "Vocabulary mismatch (auto-glossary)",
  abstention: "Abstention (false-premise rejection)",
};

function renderRetrievalLines(
  summary: BenchmarkSummary,
  tune: { best: TuneResult; baseline: TuneResult; tried: number } | null,
  gitAvailable: boolean
): string[] {
  const lines: string[] = [
    `Dataset retrieval: ${summary.tasks.length} task (repo sendiri, ground truth file relevan).`,
    `Git signals: ${gitAvailable ? "aktif" : "nonaktif (bukan repo git — wRecency/wCochange = 0)"}.`,
    ``,
    `## Suite 1 — Code Retrieval (n=${summary.tasks.length})`,
    ``,
    `| Metrik | Hasil | Ambang | Status |`,
    `|---|---|---|---|`,
    `| Hit@1 | ${pct(summary.avgHitAt1)} | — | — |`,
    `| Recall@5 | ${pct(summary.avgRecallAt5)} | — | — |`,
    `| Recall@10 (konteks penuh) | ${pct(summary.avgRecall)} | ≥ 70% | ${summary.avgRecall >= 0.7 ? "✓" : "✗"} |`,
    `| Precision@5 | ${pct(summary.avgPrecisionAt5)} | — | — |`,
    `| Precision@10 | ${pct(summary.avgPrecisionAt10)} | — | — |`,
    `| MAP@10 | ${frac(summary.avgMapAt10)} | — | — |`,
    `| MRR | ${frac(summary.avgMrr)} | — | — |`,
    `| nDCG | ${frac(summary.avgNdcg)} | — | — |`,
    `| Task recall ≥ 50% | ${pct(summary.recallAtThreshold)} | — | — |`,
    `| Irrelevant file ratio (HIGH) | ${pct(summary.avgIrrelevant)} | < 20% | ${summary.avgIrrelevant < 0.2 ? "✓" : "✗"} |`,
    `| Context reduction (estimasi) | ${pct(summary.avgReduction)} | ≥ 30% | ${summary.avgReduction >= 0.3 ? "✓" : "✗"} |`,
    `| Latency (avg / p50 / p95 / p99) | ${ms(summary.latency.avgMs)} / ${ms(summary.latency.p50Ms)} / ${ms(summary.latency.p95Ms)} / ${ms(summary.latency.p99Ms)} | — | ${summary.latency.qps.toFixed(1)} qps |`,
  ];

  const categories = Object.entries(summary.byCategory);
  if (categories.length > 0) {
    lines.push(
      ``,
      `### Breakdown per kategori`,
      ``,
      `| Kategori | N | Hit@1 | Recall@5 | Recall@10 | MRR | nDCG |`,
      `|---|---|---|---|---|---|---|`
    );
    for (const [cat, stats] of categories) {
      if (!stats) continue;
      lines.push(
        `| ${cat} | ${stats.count} | ${pct(stats.hitAt1)} | ${pct(stats.recallAt5)} | ${pct(stats.recallAt10)} | ${frac(stats.mrr)} | ${frac(stats.ndcg)} |`
      );
    }
  }

  lines.push(
    ``,
    `### Per task`,
    ``,
    `| Kategori | Task | Hit@1 | R@5 | R@10 | MRR | Irrel | Ditemukan |`,
    `|---|---|---|---|---|---|---|---|`
  );
  for (const t of summary.tasks) {
    lines.push(
      `| ${t.category} | ${escCell(t.task)} | ${pct(t.hitAt1)} | ${pct(t.recallAt5)} | ${pct(t.recall)} | ${frac(t.mrr)} | ${pct(t.irrelevantRatio)} | ${escCell(t.hits.join(", ") || "-")} |`
    );
  }

  if (tune) {
    const best = tune.best;
    lines.push(
      ``,
      `### Kalibrasi bobot (${tune.tried} kombinasi)`,
      ``,
      `Baseline: seed=${tune.baseline.weights.wSeed} prox=${tune.baseline.weights.wProximity} cent=${tune.baseline.weights.wCentrality} → recall ${pct(tune.baseline.avgRecall)}, irrelevant ${pct(tune.baseline.avgIrrelevant)}, nDCG ${frac(tune.baseline.avgNdcg)}, MRR ${frac(tune.baseline.avgMrr)}`,
      `Terbaik: seed=${best.weights.wSeed} prox=${best.weights.wProximity} cent=${best.weights.wCentrality} → recall ${pct(best.avgRecall)}, irrelevant ${pct(best.avgIrrelevant)}, nDCG ${frac(best.avgNdcg)}, MRR ${frac(best.avgMrr)}`,
      tune.best.avgRecall - tune.baseline.avgRecall > 0.05
        ? `Rekomendasi: terapkan ke \`.scopecairn/config.yml\` (gain > 5%).`
        : `Rekomendasi: pertahankan default (gain ≤ 5% — hindari overfit ke ${summary.tasks.length} task).`
    );
  }
  return lines;
}

function renderLongMemLines(lm: LongMemBenchmarkSummary): string[] {
  const lines: string[] = [
    ``,
    `## Suite 2 — LongMemEval-S Style Memory Benchmark (n=${lm.n})`,
    ``,
    `Answerable: ${lm.answerableCount}, Abstention: ${lm.abstentionCount}, Latency: avg ${ms(lm.latency.avgMs)} / p95 ${ms(lm.latency.p95Ms)} (${lm.latency.qps.toFixed(1)} qps)`,
    ``,
    `| Metrik | Hasil |`,
    `|---|---|`,
    `| Hit@1 | ${pct(lm.hitAt1)} |`,
    `| Recall@5 | ${pct(lm.recallAt5)} |`,
    `| Recall@10 | ${pct(lm.recallAt10)} |`,
    `| MRR | ${frac(lm.mrr)} |`,
    `| nDCG | ${frac(lm.ndcg)} |`,
    `| Abstention accuracy | ${pct(lm.abstentionAccuracy)} |`,
    ``,
    `| Dimensi | N | Hit@1 | Recall@5 | Recall@10 | MRR | nDCG | Abstention |`,
    `|---|---|---|---|---|---|---|---|`,
  ];
  for (const dim of Object.keys(DIMENSION_LABELS) as LongMemDimension[]) {
    const s = lm.byDimension[dim];
    lines.push(
      `| ${DIMENSION_LABELS[dim]} | ${s.count} | ${pct(s.hitAt1)} | ${pct(s.recallAt5)} | ${pct(s.recallAt10)} | ${frac(s.mrr)} | ${frac(s.ndcg)} | ${s.abstentionAcc !== undefined ? pct(s.abstentionAcc) : "—"} |`
    );
  }
  return lines;
}

function renderImpactLines(impact: ImpactBenchmarkSummary): string[] {
  const lines: string[] = [
    ``,
    `## Suite 3 — Blast Radius / Impact Recall (avg ${pct(impact.avgRecall)})`,
    ``,
    `| Target | Expected Dependents | Found | Recall |`,
    `|---|---|---|---|`,
  ];
  for (const c of impact.cases) {
    lines.push(
      `| \`${escCell(c.target)}\` | ${c.expectedDependents.length} | ${escCell(c.foundDependents.slice(0, 6).join(", ") || "-")} | ${pct(c.recall)} |`
    );
  }
  return lines;
}

function renderGuardLines(guard: GuardBenchmarkSummary): string[] {
  return [
    ``,
    `## Suite 4 — DevSecOps Safety Guard (n=${guard.totalCases})`,
    ``,
    `| Metrik | Hasil |`,
    `|---|---|`,
    `| Confusion Matrix (TP / FP / FN / TN) | ${guard.tp} / ${guard.fp} / ${guard.fn} / ${guard.tn} |`,
    `| Precision | ${pct(guard.precision)} |`,
    `| Recall | ${pct(guard.recall)} |`,
    `| F1 Score | ${frac(guard.f1)} |`,
  ];
}

function renderHistoryLines(hist: HistoryBenchmark): string[] {
  if (hist.commits === 0) {
    return [
      ``,
      `## Suite 5 — History Leave-One-Out`,
      ``,
      `Riwayat kosong (jalankan \`scopecairn scan\` di repo git).`,
    ];
  }
  return [
    ``,
    `## Suite 5 — History Leave-One-Out (${hist.commits} commits)`,
    ``,
    `| Metrik | Hasil |`,
    `|---|---|`,
    `| Recall | ${pct(hist.avgRecall)} |`,
    `| Precision | ${pct(hist.avgPrecision)} |`,
    `| File dipromosikan | ${hist.promotedTotal} |`,
  ];
}

function renderExtras(lines: string[], extras?: BenchmarkSuiteExtras): void {
  if (!extras) return;
  if (extras.longmem) lines.push(...renderLongMemLines(extras.longmem));
  if (extras.impact) lines.push(...renderImpactLines(extras.impact));
  if (extras.guard) lines.push(...renderGuardLines(extras.guard));
  if (extras.history) lines.push(...renderHistoryLines(extras.history));
}

// Laporan benchmark (§18.2): angka + metrik IR + multi-suite + protokol manual.
export function benchmarkReport(
  summary: BenchmarkSummary,
  tune: { best: TuneResult; baseline: TuneResult; tried: number } | null,
  gitAvailable: boolean,
  extras?: BenchmarkSuiteExtras
): string {
  const lines: string[] = [
    `# ScopeCairn Benchmark`,
    ``,
    ...renderRetrievalLines(summary, tune, gitAvailable),
  ];
  renderExtras(lines, extras);
  lines.push(
    ``,
    `## Protokol manual (butuh agent run)`,
    ``,
    `Otomatisasi di atas tak mengukur: token input riil, tool call, waktu,`,
    `task success, compliance rate. Protokol: 10 task nyata × 2 kondisi`,
    `(agent saja vs agent + \`scopecairn context\`), catat token/tool/file/success`,
    `per §18.2. Compliance = task dengan pemanggilan tercatat di \`invocations\`.`
  );
  return lines.join("\n");
}

export function suiteReport(data: {
  suite: string;
  gitAvailable?: boolean;
  retrieval?: BenchmarkSummary;
  tune?: { best: TuneResult; baseline: TuneResult; tried: number } | null;
  extras?: BenchmarkSuiteExtras;
}): string {
  if (data.retrieval) {
    return benchmarkReport(
      data.retrieval,
      data.tune ?? null,
      data.gitAvailable ?? false,
      data.extras
    );
  }
  const lines: string[] = [`# ScopeCairn Benchmark (suite: ${data.suite})`];
  renderExtras(lines, data.extras);
  return lines.join("\n");
}
