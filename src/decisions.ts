import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./db.js";

function decisionsPath(repoRoot: string): string {
  return path.join(dataDir(repoRoot), "decisions.md");
}

export interface ParsedDecision {
  raw: string;
  scopes: string[];
  text: string;
}

function normalizeScopePath(raw: string): string {
  return raw.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

/** Parse satu baris entri keputusan (`- YYYY-MM-DD [scope: a, b]: teks`). */
export function parseDecisionEntry(line: string): ParsedDecision {
  const m = /^-\s+\d{4}-\d{2}-\d{2}\s+\[scope:\s*([^\]]+)\]:\s*(.+)$/.exec(line);
  if (m) {
    const scopes = [
      ...new Set(
        m[1]
          .split(",")
          .map(normalizeScopePath)
          .filter(Boolean)
      ),
    ];
    return { raw: line, scopes, text: m[2].trim() };
  }
  const mGlobal = /^-\s+\d{4}-\d{2}-\d{2}:\s*(.+)$/.exec(line);
  return {
    raw: line,
    scopes: [],
    text: mGlobal ? mGlobal[1].trim() : line.replace(/^-\s*/, "").trim(),
  };
}

function decisionMatchesPaths(scopes: string[], relevantPaths: string[]): boolean {
  if (scopes.length === 0) return true;
  if (relevantPaths.length === 0) return false;
  const normRel = relevantPaths.map(normalizeScopePath).filter(Boolean);
  for (const sc of scopes) {
    for (const p of normRel) {
      if (p === sc || p.startsWith(`${sc}/`) || sc.startsWith(`${p}/`)) {
        return true;
      }
    }
  }
  return false;
}

export function loadDecisions(repoRoot: string, relevantPaths?: string[]): string | null {
  let raw: string;
  try {
    raw = fs.readFileSync(decisionsPath(repoRoot), "utf8");
  } catch {
    return null;
  }
  if (!relevantPaths) return raw;
  const entries = raw
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.trimEnd());
  const matched = entries.filter((line) => {
    const parsed = parseDecisionEntry(line);
    return decisionMatchesPaths(parsed.scopes, relevantPaths);
  });
  if (matched.length === 0) return null;
  return `# Decisions\n\n${matched.join("\n")}\n`;
}

/** Entri keputusan (baris daftar `- ...`) tanpa header, urut sebagaimana ditulis. */
export function listDecisions(repoRoot: string): string[] {
  const raw = loadDecisions(repoRoot);
  if (!raw) return [];
  return raw
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.trimEnd());
}

export function appendDecision(repoRoot: string, text: string, scopes?: string[]): void {
  // Keputusan selalu satu baris: newline mentah akan memecah daftar markdown
  // saat dibaca `context`, jadi rapikan dulu.
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length === 0) throw new Error("teks keputusan kosong");
  const normScopes = [
    ...new Set((scopes ?? []).map(normalizeScopePath).filter(Boolean)),
  ];
  const file = decisionsPath(repoRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const date = new Date().toISOString().slice(0, 10);
  const scopeTag = normScopes.length > 0 ? ` [scope: ${normScopes.join(", ")}]` : "";
  const entry = `- ${date}${scopeTag}: ${line}\n`;
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, `# Decisions\n\n${entry}`, "utf8");
  } else {
    fs.appendFileSync(file, entry, "utf8");
  }
}
