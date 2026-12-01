import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { createRequire } from "node:module";

function loadDatabaseSync(): typeof DatabaseSyncType {
  // Constructed specifier so tsup/esbuild doesn't rewrite "node:sqlite" -> "sqlite".
  const req = createRequire(import.meta.url);
  const spec = "node:" + "sqlite";
  try {
    const m = req(spec) as { DatabaseSync: typeof DatabaseSyncType };
    return m.DatabaseSync;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `ScopeCairn membutuhkan Node.js >= 22.5.0 untuk built-in 'node:sqlite' (versi aktif: ${process.version}). Detail: ${detail}`
    );
  }
}

export const DATA_DIR_NAME = ".scopecairn";
export const DB_FILE_NAME = "scopecairn.db";
export const SCHEMA_VERSION = 8;

export function dataDir(repoRoot: string): string {
  return path.join(repoRoot, DATA_DIR_NAME);
}

export function dbPath(repoRoot: string): string {
  return path.join(dataDir(repoRoot), DB_FILE_NAME);
}

export function openDb(repoRoot: string): DatabaseSyncType {
  fs.mkdirSync(dataDir(repoRoot), { recursive: true });
  const DatabaseSync = loadDatabaseSync();
  const db = new DatabaseSync(dbPath(repoRoot));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -64000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT NOT NULL UNIQUE,
      language TEXT NOT NULL,
      hash TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS symbols (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      signature TEXT NOT NULL DEFAULT '',
      start_line INTEGER NOT NULL DEFAULT 1,
      end_line INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS idx_symbols_file ON symbols(file_id);
    CREATE INDEX IF NOT EXISTS idx_symbols_name ON symbols(name);
    CREATE INDEX IF NOT EXISTS idx_symbols_type ON symbols(type);
    CREATE INDEX IF NOT EXISTS idx_symbols_file_name_type ON symbols(file_id, name, type);
    CREATE TABLE IF NOT EXISTS relationships (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
      target_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
      relationship_type TEXT NOT NULL,
      weight REAL NOT NULL DEFAULT 0.5,
      confidence REAL NOT NULL DEFAULT 1.0
    );
    CREATE INDEX IF NOT EXISTS idx_rel_source ON relationships(source_id);
    CREATE INDEX IF NOT EXISTS idx_rel_target ON relationships(target_id);
    CREATE INDEX IF NOT EXISTS idx_rel_type ON relationships(relationship_type);
    CREATE INDEX IF NOT EXISTS idx_rel_source_type ON relationships(source_id, relationship_type);
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    -- Fase 3: FTS5 symbol index (token match, bukan embedding).
    CREATE VIRTUAL TABLE IF NOT EXISTS symbol_index USING fts5(
      symbol_id UNINDEXED, tokens
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      description TEXT NOT NULL,
      complexity TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS task_context (
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      symbol_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
      score REAL NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_task_context_task ON task_context(task_id);
    -- Scope yang DIRENDER ke agent (Required/Optional/Protected), disimpan
    -- per task. Tanpa ini verify --task harus menghitung ulang scope dari
    -- task string, dan hasilnya bisa berbeda dari yang benar-benar dilihat
    -- agent (co-change history, --escalate, task SIMPLE) → false positive.
    CREATE TABLE IF NOT EXISTS task_scope (
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      tier TEXT NOT NULL,
      PRIMARY KEY (task_id, path)
    );
    CREATE INDEX IF NOT EXISTS idx_task_scope_task ON task_scope(task_id);
    -- Fase 5: invocation log untuk compliance rate (AI-5, §18).
    CREATE TABLE IF NOT EXISTS invocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
      command TEXT NOT NULL,
      full_bytes INTEGER NOT NULL DEFAULT 0,
      returned_bytes INTEGER NOT NULL DEFAULT 0,
      timestamp TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_invocations_cmd ON invocations(command);
    -- Graphify Engine: node centrality, community clustering, cycle cache.
    CREATE TABLE IF NOT EXISTS node_metrics (
      node_id INTEGER PRIMARY KEY,
      pagerank REAL NOT NULL DEFAULT 0.0,
      betweenness REAL NOT NULL DEFAULT 0.0,
      in_degree INTEGER NOT NULL DEFAULT 0,
      out_degree INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(node_id) REFERENCES symbols(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS clusters (
      node_id INTEGER PRIMARY KEY,
      cluster_id INTEGER NOT NULL,
      cluster_name TEXT,
      modularity REAL,
      FOREIGN KEY(node_id) REFERENCES symbols(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_clusters_cid ON clusters(cluster_id);
    CREATE TABLE IF NOT EXISTS cycles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cycle_hash TEXT UNIQUE,
      length INTEGER NOT NULL DEFAULT 0,
      nodes_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    -- Analogi riwayat: commit git lokal untuk history search (hanya di DB
    -- lokal .scopecairn/, tidak pernah masuk GRAPH.md/export).
    CREATE TABLE IF NOT EXISTS commits (
      sha TEXT PRIMARY KEY,
      ts INTEGER NOT NULL DEFAULT 0,
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_commits_ts ON commits(ts);
    CREATE TABLE IF NOT EXISTS commit_files (
      sha TEXT NOT NULL REFERENCES commits(sha) ON DELETE CASCADE,
      path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'M',
      old_path TEXT,
      additions INTEGER NOT NULL DEFAULT 0,
      deletions INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_commit_files_sha ON commit_files(sha);
    CREATE INDEX IF NOT EXISTS idx_commit_files_path ON commit_files(path);
    -- Cache fan-in (jumlah relasi masuk per simbol). Dipakai ranking
    -- retrieval: tanpa cache, retrieve() menghitung ulang
    -- GROUP BY target_id di seluruh tabel relationships pada SETIAP
    -- pemanggilan — O(E) penuh, dan itu bottleneck utama di repo besar.
    -- Dipopulate ulang di akhir scanRepository (satu lintasan GROUP BY).
    CREATE TABLE IF NOT EXISTS fanin (
      node_id INTEGER PRIMARY KEY,
      n INTEGER NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS commit_fts USING fts5(
      sha UNINDEXED, subject, body, paths
    );
    -- Closed-loop learning: pasangan task -> file yang terbukti berubah saat verify lulus
    CREATE TABLE IF NOT EXISTS verified_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
      description TEXT NOT NULL UNIQUE,
      files_json TEXT NOT NULL,
      verified_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS verified_tasks_fts USING fts5(
      task_id UNINDEXED, description, files
    );
    CREATE TABLE IF NOT EXISTS symbol_embeddings (
      symbol_id INTEGER PRIMARY KEY REFERENCES symbols(id) ON DELETE CASCADE,
      model TEXT NOT NULL,
      vector_json TEXT NOT NULL,
      text_hash TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  db.prepare(
    `INSERT INTO meta(key, value) VALUES ('schema_version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(String(SCHEMA_VERSION));
  // Migrasi ringan: tambah kolom tanpa membongkar skema (idempotent).
  for (const [table, column, ddl] of [
    ["relationships", "evidence", "evidence TEXT NOT NULL DEFAULT 'EXTRACTED'"],
    ["symbols", "doc", "doc TEXT NOT NULL DEFAULT ''"],
    ["invocations", "full_bytes", "full_bytes INTEGER NOT NULL DEFAULT 0"],
    ["invocations", "returned_bytes", "returned_bytes INTEGER NOT NULL DEFAULT 0"],
  ] as const) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
  db.exec(
    `UPDATE relationships SET evidence = 'INFERRED'
     WHERE relationship_type IN ('QUERIES','ROUTES_TO','TESTS') AND evidence = 'EXTRACTED'`
  );
  // Backfill SATU KALI saja. Pernah dijalankan tanpa penjaga di setiap openDb(),
  // sehingga membalik evidence='EXTRACTED' yang sengaja ditulis indexer untuk
  // CALLS receiver-typed / named-import (confidence 0.95) menjadi 'AMBIGUOUS'
  // pada perintah berikutnya. Penanda meta mencegah ulangan.
  const CALLS_BACKFILL_KEY = "migration_calls_evidence_v1";
  const callsBackfilled = db
    .prepare(`SELECT value FROM meta WHERE key = ?`)
    .get(CALLS_BACKFILL_KEY) as { value: string } | undefined;
  if (!callsBackfilled) {
    db.exec(
      `UPDATE relationships SET evidence = 'AMBIGUOUS'
       WHERE relationship_type = 'CALLS' AND confidence < 1.0 AND evidence = 'EXTRACTED'`
    );
    db.prepare(`INSERT INTO meta(key, value) VALUES (?, '1') ON CONFLICT(key) DO NOTHING`).run(
      CALLS_BACKFILL_KEY
    );
  }
  // Fase 2+3 tables are created via IF NOT EXISTS, so older DBs
  // migrate automatically on next open.
  return db;
}

export function hashContent(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

