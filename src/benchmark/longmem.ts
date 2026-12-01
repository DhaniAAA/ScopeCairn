import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { openDb } from "../db.js";
import { scanRepository } from "../scanner.js";
import { retrieve, selectHigh } from "../retrieval/retrieve.js";
import { appendDecision, loadDecisions } from "../decisions.js";
import { syncCommitFts } from "../retrieval/history/index.js";
import {
  computeHitAtK,
  computeMrr,
  computeNdcg,
  computeRecallAtK,
  percentile,
  type LatencySummary,
} from "./run.js";

export type LongMemDimension =
  | "single_session"
  | "multi_session"
  | "temporal_update"
  | "vocab_mismatch"
  | "abstention";

export interface LongMemCaseResult {
  id: number;
  dimension: LongMemDimension;
  query: string;
  expected: string[];
  retrieved: string[];
  hitAt1: number;
  recallAt5: number;
  recallAt10: number;
  mrr: number;
  ndcg: number;
  abstainedCorrectly?: boolean;
  latencyMs: number;
}

export interface LongMemDimensionStats {
  count: number;
  hitAt1: number;
  recallAt5: number;
  recallAt10: number;
  mrr: number;
  ndcg: number;
  abstentionAcc?: number;
}

export interface LongMemBenchmarkSummary {
  n: number;
  answerableCount: number;
  abstentionCount: number;
  hitAt1: number;
  recallAt5: number;
  recallAt10: number;
  mrr: number;
  ndcg: number;
  abstentionAccuracy: number;
  byDimension: Record<LongMemDimension, LongMemDimensionStats>;
  latency: LatencySummary;
  cases: LongMemCaseResult[];
}

interface SyntheticCase {
  dimension: LongMemDimension;
  query: string;
  expected: string[];
  expectedDecisionNeedle?: string;
}

const DOMAINS = [
  { id: "billing", sym: "LedgerSettlement", helper: "InvoiceTaxCalc", nl: "penagihan faktur pelanggan", oldSym: "LegacyBillingV1" },
  { id: "auth", sym: "SessionTokenIssuer", helper: "RefreshKeyVault", nl: "otentikasi masuk pengguna", oldSym: "LegacyCookieAuth" },
  { id: "inventory", sym: "WarehouseStockLock", helper: "SkuReservationPool", nl: "stok gudang barang", oldSym: "LegacyStockCounter" },
  { id: "shipping", sym: "ParcelRateEngine", helper: "CourierZoneMatrix", nl: "ongkir ekspedisi paket", oldSym: "LegacyFlatShipping" },
  { id: "notify", sym: "WebhookDispatcher", helper: "RetryBackoffQueue", nl: "notifikasi pesan antrean", oldSym: "LegacyPollNotify" },
  { id: "analytics", sym: "FunnelEventAggregator", helper: "CohortWindowStore", nl: "analitik konversi pengunjung", oldSym: "LegacyCsvStats" },
  { id: "search", sym: "CatalogFacetIndexer", helper: "SynonymFilterPipe", nl: "pencarian produk katalog", oldSym: "LegacyLikeSearch" },
  { id: "fraud", sym: "VelocityRiskScorer", helper: "DeviceFingerprintCheck", nl: "kecurangan transaksi mencurigakan", oldSym: "LegacyIpBlocklist" },
  { id: "payout", sym: "MerchantDisbursement", helper: "BankClearingBatch", nl: "pencairan dana penjual", oldSym: "LegacyManualTransfer" },
  { id: "quota", sym: "TenantRateLimiter", helper: "BurstBucketTracker", nl: "batas kuota pemakaian", oldSym: "LegacyFixedQuota" },
  { id: "refund", sym: "ChargebackReversal", helper: "DisputeEvidencePack", nl: "pengembalian dana batal", oldSym: "LegacyManualRefund" },
  { id: "loyalty", sym: "RewardPointsAccrual", helper: "TierMilestoneCalc", nl: "poin loyalitas pelanggan", oldSym: "LegacyFlatPoints" },
  { id: "subscription", sym: "RecurringPlanBiller", helper: "ProrationCycleEngine", nl: "langganan perpanjangan otomatis", oldSym: "LegacyFixedPlan" },
  { id: "checkout", sym: "CartPromoValidator", helper: "OrderConfirmPipeline", nl: "penyelesaian belanja keranjang", oldSym: "LegacySingleCheckout" },
  { id: "taxation", sym: "VatJurisdictionRules", helper: "WithholdingSlipGen", nl: "perhitungan pajak daerah", oldSym: "LegacyFlatTaxRate" },
  { id: "compliance", sym: "ImmutableAuditTrail", helper: "RetentionPolicySweep", nl: "catatan kepatuhan regulasi", oldSym: "LegacyTextAuditLog" },
  { id: "moderation", sym: "AbuseContentClassifier", helper: "QuarantineReviewQueue", nl: "penyaringan konten terlarang", oldSym: "LegacyWordFilter" },
  { id: "scheduler", sym: "CronDelayDispatcher", helper: "BacklogLeaseCoordinator", nl: "penjadwalan tugas berkala", oldSym: "LegacyLoopTimer" },
  { id: "reporting", sym: "FiscalLedgerSummary", helper: "ReconciliationCsvExport", nl: "rekap laporan keuangan", oldSym: "LegacySqlDumpReport" },
  { id: "onboarding", sym: "MerchantKycVerifier", helper: "DocumentOcrExtractor", nl: "verifikasi identitas mitra", oldSym: "LegacyPaperKyc" },
] as const;

const ABSTENTION_QUERIES = [
  "quantum entanglement photon teleportation solver",
  "blockchain zero knowledge zkSNARK prover circuit",
  "aerospace orbital trajectory kalman thrust vector",
  "molecular protein folding alpha helix dynamics",
  "kubernetes eBPF kernel xdp firewall bytecode",
  "vulkan raytracing shader bvh acceleration tree",
  "audio midi synthesizer polyphonic oscillator",
  "satellite telemetry doppler ephemeris decoder",
  "genomic crispr sequence alignment fasta parser",
  "robotics inverse kinematics lidar slam planner",
  "photovoltaic perovskite solar cell bandgap efficiency",
  "cryogenic superconducting qubit dilution refrigerator",
  "seismic tomography tectonic subduction fault inversion",
  "tokamak magnetic confinement plasma divertor equilibrium",
  "paleontology stratigraphic radiometric isotope dating",
  "cfd navier stokes compressible supersonic airfoil mesh",
  "astronomy exoplanet transit spectroscopy limb darkening",
  "geotechnical liquefaction triaxial pore pressure sensor",
  "crystallography synchrotron diffraction bragg peak solver",
  "hydrodynamics cavitation propeller wake vorticity model",
];

/**
 * Jalankan evaluasi gaya LongMemEval-S (n=100) secara deterministik & mandiri
 * di atas repositori sintetis multi-sesi (80 distractor + 20 domain lintas sesi,
 * pembaruan temporal + scoped decisions, vocabulary mismatch, dan 20 abstention).
 */
export async function runLongMemBenchmark(): Promise<LongMemBenchmarkSummary> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-longmem100-"));
  try {
    fs.mkdirSync(path.join(dir, "src", "distractors"), { recursive: true });
    // 80 file distractor untuk menguji ketahanan retrieval terhadap noise haystack
    for (let i = 0; i < 80; i++) {
      fs.writeFileSync(
        path.join(dir, "src", "distractors", `noise_${i}.ts`),
        `export function distractorJob${i}(payload: string): string {\n  return payload.trim() + "_${i}";\n}\n`,
        "utf8"
      );
    }

    const cases: SyntheticCase[] = [];
    for (let i = 0; i < DOMAINS.length; i++) {
      const d = DOMAINS[i];
      const modDir = path.join(dir, "src", d.id);
      fs.mkdirSync(modDir, { recursive: true });

      const helperRel = `src/${d.id}/helper.ts`;
      const mainRel = `src/${d.id}/service.ts`;
      const legacyRel = `src/${d.id}/legacy.ts`;

      fs.writeFileSync(
        path.join(dir, helperRel),
        `/** Helper internal untuk ${d.nl}. */\nexport function run${d.helper}(input: number): number {\n  return input + ${i + 1};\n}\n`,
        "utf8"
      );
      fs.writeFileSync(
        path.join(dir, mainRel),
        `import { run${d.helper} } from "./helper.js";\n/** Layanan utama ${d.nl} versi v2 terbaru. */\nexport function execute${d.sym}(value: number): number {\n  return run${d.helper}(value * 2);\n}\n`,
        "utf8"
      );
      fs.writeFileSync(
        path.join(dir, legacyRel),
        `/** Implementasi lama ${d.id} yang sudah diganti v2. */\nexport function run${d.oldSym}(value: number): number {\n  return value;\n}\n`,
        "utf8"
      );

      // Keputusan scoped per modul (menguji temporal update & path-scoped decisions)
      appendDecision(dir, `Gunakan ${d.sym} v2 menggantikan ${d.oldSym} untuk ${d.id}`, [`src/${d.id}`]);

      cases.push({
        dimension: "single_session",
        query: `execute${d.sym} implementation details`,
        expected: [mainRel],
      });
      cases.push({
        dimension: "multi_session",
        query: `${d.sym} calling ${d.helper} flow`,
        expected: [mainRel, helperRel],
      });
      cases.push({
        dimension: "temporal_update",
        query: `update ${d.id} ${d.sym} v2 terbaru`,
        expected: [mainRel],
        expectedDecisionNeedle: d.sym,
      });
      cases.push({
        dimension: "vocab_mismatch",
        query: `perbaiki masalah ${d.nl}`,
        expected: [mainRel, helperRel],
      });
    }

    for (const q of ABSTENTION_QUERIES) {
      cases.push({
        dimension: "abstention",
        query: q,
        expected: [],
      });
    }

    await scanRepository(dir);

    const db = openDb(dir);
    try {
      // Seed riwayat commit sintetis lintas waktu (session lama vs baru) untuk auto-glossary & recency
      const nowSec = Math.floor(Date.now() / 1000);
      const insCommit = db.prepare(
        `INSERT OR IGNORE INTO commits(sha, ts, subject, body, author) VALUES (?, ?, ?, ?, ?)`
      );
      const insCf = db.prepare(
        `INSERT OR IGNORE INTO commit_files(sha, path, status, additions, deletions) VALUES (?, ?, 'M', 10, 2)`
      );
      const shas: string[] = [];
      for (let i = 0; i < DOMAINS.length; i++) {
        const d = DOMAINS[i];
        const oldSha = `old${String(i).padStart(4, "0")}`;
        const newSha = `new${String(i).padStart(4, "0")}`;
        insCommit.run(oldSha, nowSec - 86400 * (90 + i), `feat(${d.id}): initial ${d.oldSym}`, "", "dev");
        insCf.run(oldSha, `src/${d.id}/legacy.ts`);
        insCommit.run(
          newSha,
          nowSec - 86400 * (i + 1),
          `feat(${d.id}): ${d.nl} v2 via ${d.sym}`,
          `menggantikan ${d.oldSym}`,
          "dev"
        );
        insCf.run(newSha, `src/${d.id}/service.ts`);
        insCf.run(newSha, `src/${d.id}/helper.ts`);
        shas.push(oldSha, newSha);
      }
      syncCommitFts(db, shas);

      const results: LongMemCaseResult[] = [];
      for (let i = 0; i < cases.length; i++) {
        const c = cases[i];
        const t0 = performance.now();
        const res = retrieve(db, dir, c.query);
        const latencyMs = performance.now() - t0;

        const retrieved: string[] = [];
        for (const r of res.ranked) {
          if (r.score < 0.15) break;
          if (!retrieved.includes(r.file)) retrieved.push(r.file);
          if (retrieved.length >= 10) break;
        }

        if (c.dimension === "abstention") {
          const highHits = selectHigh(res.ranked);
          const abstainedCorrectly = highHits.length === 0 && retrieved.length === 0;
          results.push({
            id: i + 1,
            dimension: c.dimension,
            query: c.query,
            expected: [],
            retrieved,
            hitAt1: abstainedCorrectly ? 1 : 0,
            recallAt5: abstainedCorrectly ? 1 : 0,
            recallAt10: abstainedCorrectly ? 1 : 0,
            mrr: abstainedCorrectly ? 1 : 0,
            ndcg: abstainedCorrectly ? 1 : 0,
            abstainedCorrectly,
            latencyMs,
          });
          continue;
        }

        let decisionBonusOk = true;
        if (c.expectedDecisionNeedle) {
          const scopedDec = loadDecisions(dir, retrieved);
          decisionBonusOk = Boolean(scopedDec?.includes(c.expectedDecisionNeedle));
        }

        const hit1 = computeHitAtK(retrieved, c.expected, 1) * (decisionBonusOk ? 1 : 0);
        const r5 = computeRecallAtK(retrieved, c.expected, 5);
        const r10 = computeRecallAtK(retrieved, c.expected, 10);
        results.push({
          id: i + 1,
          dimension: c.dimension,
          query: c.query,
          expected: c.expected,
          retrieved,
          hitAt1: hit1,
          recallAt5: r5,
          recallAt10: r10,
          mrr: computeMrr(retrieved, c.expected),
          ndcg: computeNdcg(retrieved, c.expected),
          latencyMs,
        });
      }

      const avg = (xs: number[]): number =>
        xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;

      const answerable = results.filter((r) => r.dimension !== "abstention");
      const abstentions = results.filter((r) => r.dimension === "abstention");
      const dims: LongMemDimension[] = [
        "single_session",
        "multi_session",
        "temporal_update",
        "vocab_mismatch",
        "abstention",
      ];
      const byDimension = {} as Record<LongMemDimension, LongMemDimensionStats>;
      for (const dim of dims) {
        const sub = results.filter((r) => r.dimension === dim);
        byDimension[dim] = {
          count: sub.length,
          hitAt1: avg(sub.map((r) => r.hitAt1)),
          recallAt5: avg(sub.map((r) => r.recallAt5)),
          recallAt10: avg(sub.map((r) => r.recallAt10)),
          mrr: avg(sub.map((r) => r.mrr)),
          ndcg: avg(sub.map((r) => r.ndcg)),
          ...(dim === "abstention"
            ? { abstentionAcc: avg(sub.map((r) => (r.abstainedCorrectly ? 1 : 0))) }
            : {}),
        };
      }

      const lats = results.map((r) => r.latencyMs);
      const totalMs = lats.reduce((a, b) => a + b, 0);

      return {
        n: results.length,
        answerableCount: answerable.length,
        abstentionCount: abstentions.length,
        hitAt1: avg(answerable.map((r) => r.hitAt1)),
        recallAt5: avg(answerable.map((r) => r.recallAt5)),
        recallAt10: avg(answerable.map((r) => r.recallAt10)),
        mrr: avg(answerable.map((r) => r.mrr)),
        ndcg: avg(answerable.map((r) => r.ndcg)),
        abstentionAccuracy: avg(abstentions.map((r) => (r.abstainedCorrectly ? 1 : 0))),
        byDimension,
        latency: {
          avgMs: avg(lats),
          p50Ms: percentile(lats, 50),
          p95Ms: percentile(lats, 95),
          p99Ms: percentile(lats, 99),
          totalMs,
          qps: totalMs > 0 ? (results.length / totalMs) * 1000 : 0,
        },
        cases: results,
      };
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
