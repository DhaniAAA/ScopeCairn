import type { DatabaseSync } from "node:sqlite";
import { tokenizeIdentifier } from "./tokenize.js";

// Sinkronisasi FTS5 per file — dipanggil setelah simbol file (re)insert.
export function syncFileIndex(
  db: DatabaseSync,
  fileId: number,
  relPath: string
): void {
  db.prepare(
    `DELETE FROM symbol_index WHERE symbol_id IN (SELECT id FROM symbols WHERE file_id = ?)`
  ).run(fileId);
  // File symbol itself may not exist yet in odd states — guard.
  const rows = db
    .prepare(
      `SELECT id, name, type, signature, doc FROM symbols WHERE file_id = ?`
    )
    .all(fileId) as { id: number; name: string; type: string; signature: string; doc: string }[];
  const ins = db.prepare(
    `INSERT INTO symbol_index(symbol_id, tokens) VALUES (?, ?)`
  );
  for (const r of rows) {
    const toks = tokenizeIdentifier(`${r.name} ${r.signature} ${relPath} ${r.doc ?? ""}`).join(" ");
    if (toks) ins.run(r.id, toks);
  }
}

// Hapus baris yatim (simbol yang sudah dihapus cascade).
export function cleanupIndex(db: DatabaseSync): void {
  db.exec(
    `DELETE FROM symbol_index WHERE symbol_id NOT IN (SELECT id FROM symbols)`
  );
}

export interface SeedHit {
  symbolId: number;
  bm25: number;
}

export interface DetailedSeedResult {
  hits: SeedHit[];
  unmatchedTokens: string[];
}

function charTrigrams(s: string): Set<string> {
  const clean = s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const out = new Set<string>();
  if (clean.length < 3) return out;
  for (let i = 0; i <= clean.length - 3; i++) {
    out.add(clean.slice(i, i + 3));
  }
  return out;
}

/** Kemiripan Jaccard trigram karakter [0..1] untuk fallback typo simbol. */
export function trigramSimilarity(a: string, b: string): number {
  const ta = charTrigrams(a);
  const tb = charTrigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const g of ta) if (tb.has(g)) inter++;
  const union = ta.size + tb.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Cek jarak edit 1 karakter (sisip, hapus, atau transposisi berdekatan) tanpa
 * menghitung substitusi 1-huruf (mis. `audio` vs `audit`), untuk pemulihan typo presisi.
 */
function isOneCharEdit(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    let diff = -1;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        if (diff === -1) diff = i;
        else if (i === diff + 1 && a[diff] === b[i] && a[i] === b[diff]) {
          return a.slice(i + 1) === b.slice(i + 1);
        } else return false;
      }
    }
    return false;
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) {
      i++;
      j++;
    } else {
      if (skipped) return false;
      skipped = true;
      j++;
    }
  }
  return true;
}

const FTS_TOKEN_LIMIT = 120;

// Istilah kode yang terlalu generik untuk dijadikan kecocokan nama file tunggal
// (mis. `symbol` di `symbolIndex.ts` atau `change` di `gitChanged.ts`).
const GENERIC_PATH_TOKENS = new Set([
  "file",
  "files",
  "symbol",
  "symbols",
  "simbol",
  "change",
  "changed",
  "changes",
  "test",
  "tests",
  "code",
  "data",
  "type",
  "types",
  "lock",
]);

function conceptBucket(tok: string): string {
  return tok.length >= 4 ? tok.slice(0, 4) : tok;
}

function loadIndexVocabulary(db: DatabaseSync): string[] {
  const words = new Set<string>();
  try {
    const trows = db
      .prepare(`SELECT tokens FROM symbol_index LIMIT 5000`)
      .all() as { tokens: string }[];
    for (const r of trows) {
      for (const w of r.tokens.toLowerCase().split(/\s+/)) {
        if (w.length >= 5) words.add(w);
      }
    }
  } catch {
    // abaikan
  }
  return [...words];
}

// SEED: cocokkan token task (+ alias glossary) ke symbol_index per-konsep dengan
// pembobotan IDF dan pemulihan typo per-token (bukan all-or-nothing).
export function seedSearchDetailed(
  db: DatabaseSync,
  tokens: string[],
  limit = 100
): DetailedSeedResult {
  const cleanTokens = [
    ...new Set(
      tokens
        .map((t) => t.replace(/[^a-zA-Z0-9]/g, "").toLowerCase())
        .filter((t) => t.length >= 2)
    ),
  ].slice(0, 24);
  if (cleanTokens.length === 0) return { hits: [], unmatchedTokens: [] };

  let totalDocs = 1;
  try {
    totalDocs = Math.max(
      1,
      (db.prepare(`SELECT COUNT(*) AS n FROM symbols`).get() as { n: number } | undefined)?.n ?? 1
    );
  } catch {
    totalDocs = 100;
  }

  const runFts = (query: string, cap = FTS_TOKEN_LIMIT): { symbol_id: number; rank: number }[] => {
    try {
      const lim = Math.max(1, Math.min(500, Math.floor(cap) || FTS_TOKEN_LIMIT));
      return db
        .prepare(
          `SELECT symbol_id, bm25(symbol_index) AS rank
           FROM symbol_index WHERE symbol_index MATCH ?
           ORDER BY rank LIMIT ${lim}`
        )
        .all(query) as { symbol_id: number; rank: number }[];
    } catch {
      return [];
    }
  };

  // Kumpulkan skor per (symbolId -> bucket -> skor IDF terbaik pada bucket tsb)
  const symBuckets = new Map<number, Map<string, number>>();
  const unmatched: string[] = [];
  const bucketMatched = new Set<string>();

  const recordTokenHits = (
    tok: string,
    rows: { symbol_id: number; rank: number }[],
    penalty = 1
  ): void => {
    if (rows.length === 0) return;
    const bucket = conceptBucket(tok);
    bucketMatched.add(bucket);
    const saturated = rows.length >= FTS_TOKEN_LIMIT;
    const effDf = saturated ? Math.max(rows.length, Math.round(totalDocs * 0.15)) : rows.length;
    const idf = Math.log(1 + totalDocs / (1 + effDf));
    const worst = Math.min(...rows.map((r) => r.rank));
    const range = Math.max(1e-9, 0 - worst + 1);
    for (const r of rows) {
      const norm = Math.max(0.25, Math.min(1, (0 - r.rank + 0.5) / range));
      const contrib = idf * norm * penalty;
      let bmap = symBuckets.get(r.symbol_id);
      if (!bmap) {
        bmap = new Map();
        symBuckets.set(r.symbol_id, bmap);
      }
      const prev = bmap.get(bucket) ?? 0;
      if (contrib > prev) bmap.set(bucket, contrib);
    }
  };

  for (const tok of cleanTokens) {
    const rows = runFts(`${tok}*`, FTS_TOKEN_LIMIT);
    if (rows.length > 0) {
      recordTokenHits(tok, rows, 1);
    } else if (tok.length >= 5) {
      unmatched.push(tok);
    }
  }

  // Basename path match: mencegah saturasi keyword umum (mis. `export function ...`
  // memenuhi LIMIT 120 `export*`) menyembunyikan file `src/commands/export.ts`.
  try {
    const tokenSet = new Set(
      cleanTokens.filter((t) => t.length >= 3 && !GENERIC_PATH_TOKENS.has(t))
    );
    if (tokenSet.size > 0) {
      const frows = db
        .prepare(
          `SELECT f.path, s.id, s.type
           FROM files f
           JOIN symbols s ON s.file_id = f.id`
        )
        .all() as Array<{ path: string; id: number; type: string }>;
      const pathHitsByTok = new Map<string, Array<{ symbol_id: number; rank: number }>>();
      const matchedFileBases = new Map<string, string[]>();
      for (const r of frows) {
        let matched = matchedFileBases.get(r.path);
        if (!matched) {
          const base = (r.path.split(/[\\/]/).pop() ?? "").replace(/\.[^.]+$/, "");
          if (/(-lock|\.lock)$/i.test(base) || base === "bun.lockb") {
            matched = [];
          } else {
            const btoks = tokenizeIdentifier(base).filter(
              (b) => b.length >= 3 && b !== "index" && !GENERIC_PATH_TOKENS.has(b)
            );
            matched = btoks.filter((b) => tokenSet.has(b));
          }
          matchedFileBases.set(r.path, matched);
        }
        if (matched.length === 0 || r.type === "variable") continue;
        for (const mtok of matched) {
          let list = pathHitsByTok.get(mtok);
          if (!list) {
            list = [];
            pathHitsByTok.set(mtok, list);
          }
          list.push({ symbol_id: r.id, rank: r.type === "file" ? -1.5 : -2 });
        }
      }
      for (const [mtok, list] of pathHitsByTok) {
        recordTokenHits(mtok, list, 0.9);
      }
    }
  } catch {
    // abaikan
  }

  // Pemulihan typo per-token hanya untuk token >= 5 char yang bucket-nya belum cocok sama sekali
  const needRecovery = unmatched.filter((t) => !bucketMatched.has(conceptBucket(t)));
  if (needRecovery.length > 0) {
    const stillMissing: string[] = [];
    for (const tok of needRecovery) {
      let recovered = false;
      if (tok.length >= 6) {
        const variants = new Set<string>();
        for (let i = 0; i < tok.length; i++) variants.add(tok.slice(0, i) + tok.slice(i + 1));
        for (let i = 0; i + 1 < tok.length; i++) {
          const c = tok.split("");
          [c[i], c[i + 1]] = [c[i + 1]!, c[i]!];
          variants.add(c.join(""));
        }
        const vq = [...variants].join(" OR ");
        if (vq) {
          const vrows = runFts(vq, 60);
          if (vrows.length > 0) {
            recordTokenHits(tok, vrows, 0.8);
            recovered = true;
          }
        }
      }
      if (!recovered) stillMissing.push(tok);
    }

    if (stillMissing.length > 0) {
      const vocab = loadIndexVocabulary(db);
      for (const tok of stillMissing) {
        const candidates: Array<{ word: string; score: number }> = [];
        for (const w of vocab) {
          if (isOneCharEdit(tok, w)) {
            candidates.push({ word: w, score: 0.85 });
            continue;
          }
          if (tok.length >= 6 && w.length >= 6) {
            const lenRatio = Math.min(tok.length, w.length) / Math.max(tok.length, w.length);
            if (lenRatio < 0.6) continue;
            const sim = trigramSimilarity(tok, w);
            if (sim >= 0.44) candidates.push({ word: w, score: sim });
          }
        }
        if (candidates.length > 0) {
          candidates.sort((a, b) => b.score - a.score);
          const topWords = candidates.slice(0, 2);
          const ftsQ = topWords.map((c) => c.word).join(" OR ");
          const rows = runFts(ftsQ, 60);
          if (rows.length > 0) {
            recordTokenHits(tok, rows, Math.min(0.85, topWords[0]!.score * 0.85));
          }
        }
      }
    }
  }

  const stillUnmatched = unmatched.filter((t) => !bucketMatched.has(conceptBucket(t)));
  if (symBuckets.size === 0) return { hits: [], unmatchedTokens: stillUnmatched };

  const scored: Array<{ symbolId: number; raw: number }> = [];
  let maxRaw = 0;
  for (const [symbolId, bmap] of symBuckets) {
    let raw = 0;
    for (const v of bmap.values()) raw += v;
    if (raw > maxRaw) maxRaw = raw;
    scored.push({ symbolId, raw });
  }
  scored.sort((a, b) => b.raw - a.raw);

  const denom = Math.max(1e-9, maxRaw);
  const finalLimit = Math.max(1, Math.floor(limit) || 100);
  const hits: SeedHit[] = scored.slice(0, finalLimit).map((s) => ({
    symbolId: s.symbolId,
    bm25: Math.max(0, Math.min(1, s.raw / denom)),
  }));
  return { hits, unmatchedTokens: stillUnmatched };
}

export function seedSearch(
  db: DatabaseSync,
  tokens: string[],
  limit = 100
): SeedHit[] {
  return seedSearchDetailed(db, tokens, limit).hits;
}
