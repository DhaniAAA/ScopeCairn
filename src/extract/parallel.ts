import fs from "node:fs";
import os from "node:os";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { prepareTreeSitter } from "../treesitter.js";
import { grammarForPath } from "./treeSitter.js";
import { extractFile } from "./index.js";
import type { FileExtraction } from "./types.js";
import type { ParseWorkerResponse } from "./parseWorker.js";

export const PARALLEL_PARSE_THRESHOLD = 40;

function resolveWorkerSpec(): { url: URL; execArgv?: string[] } | null {
  for (const candidate of ["./extract/parseWorker.js", "./parseWorker.js"]) {
    const jsUrl = new URL(candidate, import.meta.url);
    if (fs.existsSync(fileURLToPath(jsUrl))) {
      return { url: jsUrl };
    }
  }
  const tsUrl = new URL("./parseWorker.ts", import.meta.url);
  if (fs.existsSync(fileURLToPath(tsUrl))) {
    return { url: tsUrl, execArgv: process.execArgv };
  }
  return null;
}

function runWorkerChunk(
  spec: { url: URL; execArgv?: string[] },
  items: Array<{ rel: string; content: string }>
): Promise<Array<{ rel: string; extraction: FileExtraction | null }>> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(spec.url, spec.execArgv ? { execArgv: spec.execArgv } : undefined);
    let settled = false;
    const finish = (err: Error | null, res?: Array<{ rel: string; extraction: FileExtraction | null }>) => {
      if (settled) return;
      settled = true;
      void worker.terminate();
      if (err) reject(err);
      else resolve(res ?? []);
    };
    worker.on("message", (msg: ParseWorkerResponse) => {
      finish(null, msg.results);
    });
    worker.on("error", (err) => finish(err instanceof Error ? err : new Error(String(err))));
    worker.on("exit", (code) => {
      if (!settled && code !== 0) {
        finish(new Error(`parseWorker exited with code ${code}`));
      }
    });
    worker.postMessage({ id: 1, items });
  });
}

/**
 * Ekstrak AST Tree-sitter secara paralel menggunakan `node:worker_threads`
 * untuk repo besar (`>= PARALLEL_PARSE_THRESHOLD` file), dengan fallback sekuensial otomatis.
 */
export async function extractFilesParallel(
  files: Array<{ rel: string; content: string }>,
  opts: { forceWorker?: boolean; concurrency?: number } = {}
): Promise<Map<string, FileExtraction>> {
  const out = new Map<string, FileExtraction>();
  if (files.length === 0) return out;

  const spec = resolveWorkerSpec();
  const useWorkers = Boolean(spec) && (opts.forceWorker === true || files.length >= PARALLEL_PARSE_THRESHOLD);

  if (useWorkers && spec) {
    const cpus = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
    const workerCount = Math.max(1, Math.min(opts.concurrency ?? Math.min(cpus, 4), files.length));
    const chunkSize = Math.ceil(files.length / workerCount);
    const chunks: Array<Array<{ rel: string; content: string }>> = [];
    for (let i = 0; i < files.length; i += chunkSize) {
      chunks.push(files.slice(i, i + chunkSize));
    }
    try {
      const settled = await Promise.all(chunks.map((c) => runWorkerChunk(spec, c)));
      for (const batch of settled) {
        for (const r of batch) {
          if (r.extraction) out.set(r.rel, r.extraction);
        }
      }
    } catch {
      // Fallback ke sekuensial untuk file yang belum selesai
    }
  }

  const missing = files.filter((f) => !out.has(f.rel));
  if (missing.length > 0) {
    const grammars = missing
      .map((f) => grammarForPath(f.rel))
      .filter((g): g is string => g !== null);
    await prepareTreeSitter(grammars);
    for (const f of missing) {
      out.set(f.rel, extractFile(f.rel, f.content));
    }
  }

  return out;
}
