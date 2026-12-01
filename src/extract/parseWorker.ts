import { parentPort } from "node:worker_threads";
import { prepareTreeSitter } from "../treesitter.js";
import { grammarForPath } from "./treeSitter.js";
import { extractFile } from "./index.js";
import type { FileExtraction } from "./types.js";

export interface ParseWorkerRequest {
  id: number;
  items: Array<{ rel: string; content: string }>;
}

export interface ParseWorkerResponse {
  id: number;
  results: Array<{ rel: string; extraction: FileExtraction | null }>;
}

if (parentPort) {
  parentPort.on("message", async (msg: ParseWorkerRequest) => {
    const grammars = msg.items
      .map((item) => grammarForPath(item.rel))
      .filter((g): g is string => g !== null);
    await prepareTreeSitter(grammars);
    const results = msg.items.map((item) => {
      try {
        return { rel: item.rel, extraction: extractFile(item.rel, item.content) };
      } catch {
        return { rel: item.rel, extraction: null };
      }
    });
    parentPort?.postMessage({ id: msg.id, results } satisfies ParseWorkerResponse);
  });
}
