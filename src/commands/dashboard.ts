import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDb, dataDir } from "../db.js";
import { detectAdapters } from "../adapters/index.js";
import { collectUsage, fmtBytes, type UsageStats } from "../usage.js";
import { findDeadCode, filterDeadByConfidence } from "./dead.js";
import { getCycles, describeCycle } from "../graph/cycles.js";
import { esc, GRAPH_HTML_NAME } from "../graph/visual.js";

interface ChurnHotspot {
  path: string;
  churn: number;
  pagerank: number;
  fanin: number;
  riskScore: number;
}

function queryChurnHotspots(db: DatabaseSync): ChurnHotspot[] {
  try {
    const rows = db
      .prepare(
        `SELECT cf.path AS path,
                COUNT(DISTINCT cf.sha) AS churn,
                COALESCE(MAX(nm.pagerank), 0) AS pagerank,
                COALESCE(SUM(fi.n), 0) AS fanin
         FROM commit_files cf
         JOIN files f ON f.path = cf.path
         LEFT JOIN symbols s ON s.file_id = f.id
         LEFT JOIN node_metrics nm ON nm.node_id = s.id
         LEFT JOIN fanin fi ON fi.node_id = s.id
         GROUP BY cf.path
         HAVING churn > 0
         ORDER BY (COUNT(DISTINCT cf.sha) * (1.0 + COALESCE(MAX(nm.pagerank), 0) * 1000.0 + COALESCE(SUM(fi.n), 0) * 0.1)) DESC
         LIMIT 10`
      )
      .all() as Array<{ path: string; churn: number; pagerank: number; fanin: number }>;
    return rows.map((r) => ({
      ...r,
      riskScore: r.churn * (1 + r.pagerank * 1000 + r.fanin * 0.1),
    }));
  } catch {
    return [];
  }
}

export function buildDashboardHtml(db: DatabaseSync, repoRoot: string): string {
  const files = (db.prepare(`SELECT COUNT(*) AS n FROM files`).get() as { n: number }).n;
  const symbols = (db.prepare(`SELECT COUNT(*) AS n FROM symbols`).get() as { n: number }).n;
  const rels = (db.prepare(`SELECT COUNT(*) AS n FROM relationships`).get() as { n: number }).n;

  const top = db
    .prepare(
      `SELECT s.name AS name, f.path AS file, COUNT(r.target_id) AS n
       FROM relationships r
       JOIN symbols s ON s.id = r.target_id
       JOIN files f ON f.id = s.file_id
       GROUP BY r.target_id ORDER BY n DESC LIMIT 12`
    )
    .all() as { name: string; file: string; n: number }[];

  let adapters: string[] = [];
  try {
    const paths = (db.prepare(`SELECT path FROM files`).all() as { path: string }[]).map((r) => r.path);
    adapters = detectAdapters(paths, repoRoot).map((a) => a.id);
  } catch {
    // ignore
  }

  let tasks: { description: string; complexity: string; created_at: string; completed_at: string | null }[] = [];
  try {
    tasks = db
      .prepare(
        `SELECT description, complexity, created_at, completed_at FROM tasks ORDER BY id DESC LIMIT 12`
      )
      .all() as typeof tasks;
  } catch {
    // pre-existing DB without tasks table
  }

  let usage: UsageStats | null = null;
  try {
    usage = collectUsage(db);
  } catch {
    usage = null;
  }

  let highDeadCount = 0;
  let highDeadFindings: Array<{ name: string; type: string; path: string; startLine: number }> = [];
  try {
    const highDead = filterDeadByConfidence(findDeadCode(db, repoRoot), "high");
    highDeadCount = highDead.total;
    highDeadFindings = highDead.findings.slice(0, 10);
  } catch {
    // ignore on minimal DBs
  }

  let cycleDescriptions: string[] = [];
  try {
    const cycles = getCycles(db, 10);
    cycleDescriptions = cycles.map((c) => describeCycle(db, c, 8));
  } catch {
    cycleDescriptions = [];
  }

  const hotspots = queryChurnHotspots(db);
  const graphHtmlExists = fs.existsSync(path.join(dataDir(repoRoot), GRAPH_HTML_NAME));
  const compliancePct =
    usage && usage.tasks > 0 ? `${Math.round((usage.closedLoop / usage.tasks) * 100)}%` : "n/a";
  const complianceSub =
    usage && usage.tasks > 0 ? `${usage.closedLoop}/${usage.tasks} closed-loop` : "no tasks yet";
  const tokensSavedVal =
    usage && usage.savings.fullBytes > 0
      ? `~${usage.savings.tokensSavedEst.toLocaleString("en-US")}`
      : "0";
  const tokensSavedSub =
    usage && usage.savings.fullBytes > 0
      ? `${fmtBytes(usage.savings.bytesSaved)} (${usage.savings.pctSaved ?? 0}%)`
      : "run context / read";

  const hotspotRows =
    hotspots
      .map(
        (h) =>
          `<tr><td><code>${esc(h.path)}</code></td><td>${h.churn}</td><td>${h.pagerank.toFixed(4)}</td><td>${h.fanin}</td><td><strong>${h.riskScore.toFixed(1)}</strong></td></tr>`
      )
      .join("\n") || `<tr><td colspan="5" class="muted">No commit churn data yet</td></tr>`;

  const deadRows =
    highDeadFindings
      .map(
        (d) =>
          `<tr><td><code>${esc(d.name)}</code></td><td>${esc(d.type)}</td><td><code>${esc(d.path)}${d.type === "file" ? "" : `:${d.startLine}`}</code></td></tr>`
      )
      .join("\n") || `<tr><td colspan="3" class="ok">No high-confidence dead code</td></tr>`;

  const cycleItems =
    cycleDescriptions.length > 0
      ? cycleDescriptions.map((c) => `<li class="warn"><code>${esc(c)}</code></li>`).join("\n")
      : `<li class="ok">0 circular dependencies detected</li>`;

  const topRows =
    top
      .map(
        (t) =>
          `<tr><td><code>${esc(t.name)}</code></td><td><code>${esc(t.file)}</code></td><td>${t.n}</td></tr>`
      )
      .join("\n") || `<tr><td colspan="3" class="muted">-</td></tr>`;

  const taskRows =
    tasks
      .map(
        (t) =>
          `<tr><td>${esc(t.description)}</td><td><span class="pill">${esc(t.complexity || "SIMPLE")}</span></td><td>${esc(t.created_at)}</td><td>${t.completed_at ? esc(t.completed_at) : "-"}</td></tr>`
      )
      .join("\n") || `<tr><td colspan="4" class="muted">-</td></tr>`;

  const adapterBadges =
    adapters.length > 0
      ? adapters.map((a) => `<span class="pill">${esc(a)}</span>`).join(" ")
      : `<span class="muted">None detected</span>`;

  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ScopeCairn Unified Health Dashboard</title>
<style>
  :root {
    --bg: #0b1120; --surface: #111a2e; --border: #1e293b;
    --ink: #f1f5f9; --muted: #94a3b8; --accent: #38bdf8;
    --ok: #34d399; --warn: #fbbf24; --danger: #f87171;
  }
  [data-theme="light"] {
    --bg: #f8fafc; --surface: #ffffff; --border: #e2e8f0;
    --ink: #0f172a; --muted: #64748b; --accent: #0284c7;
    --ok: #059669; --warn: #d97706; --danger: #dc2626;
  }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 2rem; background: var(--bg); color: var(--ink); line-height: 1.5; }
  .wrap { max-width: 1120px; margin: 0 auto; }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 1rem; margin-bottom: 1.5rem; }
  h1 { margin: 0; font-size: 1.5rem; }
  .actions { display: flex; gap: 0.75rem; align-items: center; }
  .btn { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.45rem 0.9rem; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--ink); text-decoration: none; font-size: 0.875rem; cursor: pointer; }
  .btn.primary { background: var(--accent); color: #082f49; border-color: transparent; font-weight: 600; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 1rem; margin-bottom: 1.75rem; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 1rem 1.2rem; }
  .card .label { font-size: 0.78rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .card .n { font-size: 1.65rem; font-weight: 700; margin: 0.2rem 0; }
  .card .sub { font-size: 0.8rem; color: var(--muted); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 1.25rem; margin-bottom: 1.5rem; }
  .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 1.1rem 1.25rem; }
  h2 { font-size: 1rem; margin: 0 0 0.75rem 0; }
  table { border-collapse: collapse; width: 100%; font-size: 0.86rem; }
  th, td { border-bottom: 1px solid var(--border); padding: 0.45rem 0.5rem; text-align: left; }
  th { color: var(--muted); font-weight: 600; font-size: 0.78rem; text-transform: uppercase; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.82rem; }
  .pill { display: inline-block; padding: 0.12rem 0.5rem; border-radius: 999px; border: 1px solid var(--border); font-size: 0.75rem; }
  .ok { color: var(--ok); } .warn { color: var(--warn); } .danger { color: var(--danger); } .muted { color: var(--muted); }
  ul.clean { margin: 0; padding-left: 1.1rem; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>ScopeCairn Unified Health Dashboard</h1>
      <div class="muted" style="font-size:0.85rem;">${esc(path.basename(path.resolve(repoRoot)))} · Local-first codebase intelligence</div>
    </div>
    <div class="actions">
      <a class="btn primary" href="${GRAPH_HTML_NAME}">${graphHtmlExists ? "Open Knowledge Graph (GRAPH.html) →" : "GRAPH.html (run scan) →"}</a>
      <button class="btn" onclick="document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'">Toggle Theme</button>
    </div>
  </header>

  <div class="cards">
    <div class="card"><div class="label">Index</div><div class="n">${files}</div><div class="sub">${symbols} symbols · ${rels} rels</div></div>
    <div class="card"><div class="label">Tokens Saved</div><div class="n ok">${tokensSavedVal}</div><div class="sub">${esc(tokensSavedSub)}</div></div>
    <div class="card"><div class="label">Closed-Loop Compliance</div><div class="n">${esc(compliancePct)}</div><div class="sub">${esc(complianceSub)}</div></div>
    <div class="card"><div class="label">Dead Code (High)</div><div class="n ${highDeadCount > 0 ? "warn" : "ok"}">${highDeadCount}</div><div class="sub">confidence = high</div></div>
    <div class="card"><div class="label">Circular Deps</div><div class="n ${cycleDescriptions.length > 0 ? "danger" : "ok"}">${cycleDescriptions.length}</div><div class="sub">Tarjan SCC cycles</div></div>
  </div>

  <div class="grid">
    <section class="panel">
      <h2>Churn × PageRank Risk Hotspots</h2>
      <table><thead><tr><th>File</th><th>Churn</th><th>PageRank</th><th>Fan-in</th><th>Risk</th></tr></thead><tbody>
        ${hotspotRows}
      </tbody></table>
    </section>

    <section class="panel">
      <h2>Dead Code Summary (--confidence high)</h2>
      <table><thead><tr><th>Symbol</th><th>Type</th><th>Location</th></tr></thead><tbody>
        ${deadRows}
      </tbody></table>
    </section>
  </div>

  <div class="grid">
    <section class="panel">
      <h2>Circular Dependencies</h2>
      <ul class="clean">${cycleItems}</ul>
      <h2 style="margin-top:1.25rem;">Detected Adapters</h2>
      <div>${adapterBadges}</div>
    </section>

    <section class="panel">
      <h2>Top Symbols by Fan-in</h2>
      <table><thead><tr><th>Symbol</th><th>File</th><th>Incoming</th></tr></thead><tbody>
        ${topRows}
      </tbody></table>
    </section>
  </div>

  <section class="panel">
    <h2>Recent Tasks</h2>
    <table><thead><tr><th>Description</th><th>Complexity</th><th>Created</th><th>Completed</th></tr></thead><tbody>
      ${taskRows}
    </tbody></table>
  </section>
</div>
</body>
</html>
`;
}

export function cmdDashboard(repoRoot: string, opts: { out?: string }): void {
  const db = openDb(repoRoot);
  try {
    const html = buildDashboardHtml(db, repoRoot);
    const dest = opts.out ?? path.join(dataDir(repoRoot), "dashboard.html");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, html, "utf8");
    console.log(`Dashboard written → ${dest}`);
  } finally {
    db.close();
  }
}
