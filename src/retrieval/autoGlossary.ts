import type { DatabaseSync } from "node:sqlite";
import { tokenizeIdentifier } from "./tokenize.js";

const AUTO_GLOSSARY_STOP = new Set([
  "add",
  "all",
  "and",
  "are",
  "chore",
  "code",
  "const",
  "data",
  "docs",
  "feat",
  "file",
  "files",
  "fix",
  "for",
  "from",
  "function",
  "get",
  "handle",
  "index",
  "init",
  "into",
  "let",
  "make",
  "method",
  "new",
  "not",
  "only",
  "param",
  "refactor",
  "return",
  "returns",
  "run",
  "set",
  "src",
  "test",
  "tests",
  "the",
  "this",
  "true",
  "false",
  "type",
  "update",
  "use",
  "used",
  "using",
  "utils",
  "void",
  "when",
  "with",
]);

function meaningfulTokens(text: string): string[] {
  return tokenizeIdentifier(text).filter(
    (t) => t.length >= 3 && !AUTO_GLOSSARY_STOP.has(t) && !/^\d+$/.test(t)
  );
}

/**
 * Ekstrak auto-glossary tanpa dependensi eksternal dari:
 * 1) `commits` (subject/body) <-> simbol pada `commit_files` yang diubah commit tsb
 * 2) `symbols.doc` (JSDoc/docstring) <-> token nama simbol terkait
 * Mengatasi vocabulary mismatch antara prompt bahasa natural dan nama identifier kode.
 */
export function buildAutoGlossary(db: DatabaseSync): Map<string, string[]> {
  const counts = new Map<string, Map<string, number>>();
  const addLink = (nlTerm: string, codeTerm: string, weight = 1): void => {
    if (nlTerm === codeTerm) return;
    let m = counts.get(nlTerm);
    if (!m) {
      m = new Map();
      counts.set(nlTerm, m);
    }
    m.set(codeTerm, (m.get(codeTerm) ?? 0) + weight);
  };

  // 1. Sumber symbols.doc (JSDoc / docstring)
  try {
    const docRows = db
      .prepare(
        `SELECT name, doc FROM symbols
         WHERE type != 'file' AND doc IS NOT NULL AND doc != ''
         LIMIT 1000`
      )
      .all() as { name: string; doc: string }[];
    for (const r of docRows) {
      const codeToks = meaningfulTokens(r.name);
      if (codeToks.length === 0) continue;
      const docToks = [...new Set(meaningfulTokens(r.doc))];
      for (const dt of docToks) {
        for (const ct of codeToks) {
          addLink(dt, ct, 2);
        }
      }
    }
  } catch {
    // kolom doc atau tabel symbols tidak tersedia — lewati
  }

  // 2. Sumber commits (subject/body) <-> simbol pada file yang disentuh commit
  try {
    const commitRows = db
      .prepare(
        `SELECT c.subject, c.body, GROUP_CONCAT(DISTINCT s.name) AS sym_names
         FROM commits c
         JOIN commit_files cf ON cf.sha = c.sha
         JOIN files f ON f.path = cf.path
         JOIN symbols s ON s.file_id = f.id AND s.type != 'file'
         GROUP BY c.sha
         ORDER BY c.ts DESC
         LIMIT 250`
      )
      .all() as { subject: string; body: string; sym_names: string | null }[];
    for (const c of commitRows) {
      if (!c.sym_names) continue;
      const msgToks = [...new Set(meaningfulTokens(`${c.subject} ${c.body}`))];
      const symToks = [...new Set(meaningfulTokens(c.sym_names.split(",").slice(0, 12).join(" ")))];
      for (const mt of msgToks) {
        for (const st of symToks) {
          addLink(mt, st, 1);
        }
      }
    }
  } catch {
    // tabel commits kosong / tak tersedia — lewati
  }

  const out = new Map<string, string[]>();
  for (const [term, codeMap] of counts.entries()) {
    // Filter IDF/spesifisitas: istilah terlalu umum yang terhubung ke > 12 token kode
    // berbeda (mis. "routes", "models", "diff") justru mengencerkan presisi FTS5.
    if (codeMap.size > 12) continue;
    const top = [...codeMap.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([tok]) => tok);
    if (top.length > 0) out.set(term, top);
  }
  return out;
}
