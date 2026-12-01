import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { RetrievalConfig } from "./config.js";

/** Cosine similarity antara dua vektor embedding (0 jika panjang beda / nol). */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Reciprocal Rank Fusion (RRF): gabungkan beberapa daftar peringkat terurut
 * (mis. BM25, graph PPR, semantic vector) menjadi skor gabungan ternormalisasi [0..1].
 */
export function applyRrfFusion(
  rankedLists: Array<Array<{ id: number; score: number }>>,
  k = 60
): Map<number, number> {
  const raw = new Map<number, number>();
  const safeK = Math.max(1, k);
  for (const list of rankedLists) {
    const sorted = [...list].sort((a, b) => b.score - a.score);
    for (let i = 0; i < sorted.length; i++) {
      const id = sorted[i].id;
      const contrib = 1 / (safeK + i + 1);
      raw.set(id, (raw.get(id) ?? 0) + contrib);
    }
  }
  let maxVal = 0;
  for (const v of raw.values()) {
    if (v > maxVal) maxVal = v;
  }
  const norm = new Map<number, number>();
  if (maxVal <= 0) return norm;
  for (const [id, v] of raw.entries()) {
    norm.set(id, v / maxVal);
  }
  return norm;
}

/**
 * Minta embedding dari Ollama lokal (`POST /api/embeddings` atau `/api/embed`).
 * Selalu fail-soft (return `null`) bila Ollama mati atau timeout.
 */
export async function queryOllamaEmbedding(
  baseUrl: string,
  model: string,
  prompt: string,
  timeoutMs = 1500
): Promise<number[] | null> {
  const cleanUrl = baseUrl.replace(/\/+$/, "");
  try {
    const res = await fetch(`${cleanUrl}/api/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, prompt }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { embedding?: unknown };
    if (Array.isArray(data.embedding) && data.embedding.every((x) => typeof x === "number")) {
      return data.embedding as number[];
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Cari simbol paling mirip secara semantik dari tabel `symbol_embeddings` lokal
 * (hanya dijalankan bila `config.embeddingProvider === "ollama"`).
 */
export async function semanticSearchOllama(
  db: DatabaseSync,
  config: RetrievalConfig,
  queryText: string,
  limit = 30
): Promise<Array<{ id: number; score: number }>> {
  if (config.embeddingProvider !== "ollama") return [];
  let rows: Array<{ symbol_id: number; vector_json: string }>;
  try {
    rows = db
      .prepare(`SELECT symbol_id, vector_json FROM symbol_embeddings WHERE model = ?`)
      .all(config.embeddingModel) as Array<{ symbol_id: number; vector_json: string }>;
  } catch {
    return [];
  }
  if (rows.length === 0) return [];

  const qVec = await queryOllamaEmbedding(config.embeddingUrl, config.embeddingModel, queryText);
  if (!qVec) return [];

  const scored: Array<{ id: number; score: number }> = [];
  for (const r of rows) {
    try {
      const vec = JSON.parse(r.vector_json) as number[];
      const sim = cosineSimilarity(qVec, vec);
      if (sim > 0.1) scored.push({ id: r.symbol_id, score: sim });
    } catch {
      // abaikan vektor korup
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

/** Sinkronkan embedding simbol ke SQLite lokal via Ollama (opt-in best-effort). */
export async function syncSymbolEmbeddings(
  db: DatabaseSync,
  config: RetrievalConfig,
  limit = 50
): Promise<number> {
  if (config.embeddingProvider !== "ollama") return 0;
  let rows: Array<{ id: number; name: string; signature: string; doc: string; file: string }>;
  try {
    rows = db
      .prepare(
        `SELECT s.id, s.name, s.signature, s.doc, f.path AS file
         FROM symbols s
         JOIN files f ON f.id = s.file_id
         WHERE s.type != 'file'
         LIMIT ?`
      )
      .all(limit) as typeof rows;
  } catch {
    return 0;
  }
  let written = 0;
  const upsert = db.prepare(
    `INSERT INTO symbol_embeddings(symbol_id, model, vector_json, text_hash)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(symbol_id) DO UPDATE SET
       model = excluded.model,
       vector_json = excluded.vector_json,
       text_hash = excluded.text_hash,
       updated_at = datetime('now')`
  );
  for (const r of rows) {
    const text = `${r.name} ${r.signature} ${r.doc} ${r.file}`.trim();
    const hash = crypto.createHash("sha1").update(`${config.embeddingModel}:${text}`).digest("hex");
    const existing = db
      .prepare(`SELECT text_hash FROM symbol_embeddings WHERE symbol_id = ?`)
      .get(r.id) as { text_hash: string } | undefined;
    if (existing?.text_hash === hash) continue;
    const vec = await queryOllamaEmbedding(config.embeddingUrl, config.embeddingModel, text, 2500);
    if (!vec) break; // Ollama tidak tersedia — hentikan lebih awal tanpa error
    upsert.run(r.id, config.embeddingModel, JSON.stringify(vec), hash);
    written++;
  }
  return written;
}
