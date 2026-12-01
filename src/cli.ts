import { Command, InvalidOptionArgumentError } from "commander";
import path from "node:path";
import { cmdScan } from "./commands/scan.js";
import { cmdStatus } from "./commands/status.js";
import { cmdGraph } from "./commands/graph.js";
import { cmdPath } from "./commands/path.js";
import { cmdExport } from "./commands/export.js";
import { cmdRead } from "./commands/read.js";
import { cmdContext } from "./commands/context.js";
import { cmdMap } from "./commands/map.js";
import { cmdHistory } from "./commands/history.js";
import { cmdImpact } from "./commands/impact.js";
import { cmdInit } from "./commands/init.js";
import { cmdBenchmark } from "./commands/benchmark.js";
import { cmdTestSelect } from "./commands/testselect.js";
import { cmdVerify } from "./commands/verify.js";
import { cmdDiff } from "./commands/diff.js";
import { cmdDeps } from "./commands/deps.js";
import { cmdArchCheck } from "./commands/archcheck.js";
import { cmdUpdate } from "./commands/update.js";
import { cmdDecide } from "./commands/decide.js";
import { cmdReuse } from "./commands/reuse.js";
import { cmdDead } from "./commands/dead.js";
import { cmdSessionSave, cmdSessionLoad } from "./commands/session.js";
import { registerAgentCommands } from "./commands/agents.js";
import pkg from "../package.json" with { type: "json" };

/**
 * Coercion integer untuk opsi Commander.
 *
 * Jangan pernah memakai `parseInt` langsung: Commander memanggil
 * `fn(value, previous)`, dan argumen kedua `parseInt` adalah RADIX.
 * `--debounce 300 --debounce 700` jadi `parseInt("700", 300)` → `NaN`,
 * yang lalu lolos ke `setTimeout(fn, NaN)` (0 ms → scan storm) dan
 * `slice(0, NaN)` (hasil kosong). Input buruk ditolak di sini, bukan diam.
 */
function intArg(value: string, _previous: number): number {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) {
    throw new InvalidOptionArgumentError(`expected integer, got "${value}"`);
  }
  return n;
}

const program = new Command();
program
  .name("scopecairn")
  .description("ScopeCairn — local-first codebase intelligence layer")
  .version((pkg as { version: string }).version)
  .addHelpText(
    "after",
    `
6 Core Commands:
  $ scopecairn scan                       index repository (--rebuild, --clean, --watch)
  $ scopecairn context "add login"        AI agent context + scope for a task
  $ scopecairn impact src/indexer.ts      change blast radius & test selection (--run-tests)
  $ scopecairn graph buildContext         inspect graph relations, path (--to), export (--export)
  $ scopecairn verify                     safety guard: protected, scope, cycles (--diff, --arch, --dod)
  $ scopecairn status                     health & index status (--doctor, --html, --usage)

Helper & Setup Commands:
  $ scopecairn init                      index repo + setup agent integration
  $ scopecairn reuse "<desc or sig>"     find existing similar functions/classes before creating new ones
  $ scopecairn dead                      report unreferenced symbols and files with confidence levels
  $ scopecairn session <save|load>       save or load working session state (.scopecairn/session.md)
  $ scopecairn read symbol indexFileSymbols symbol-level source excerpt
  $ scopecairn decide "pakai X karena Y"  catat keputusan arsitektur (tanpa argumen: daftar)

Previous standalone commands (rebuild, clean, watch, doctor, dashboard,
test-select, path, export, diff, arch-check, history) still work as hidden
aliases mapped into the commands above. benchmark (dev-only) and update
(deprecated, use npm) are also hidden from this list.

Agent commands (context, reuse, dead, impact, read, graph, status, verify) are
read-only toward source and only write to .scopecairn/ — safe to allowlist.
`
  );

function repoRoot(): string {
  return path.resolve(process.cwd());
}

/** Resolve repo root dari argumen path opsional (`./`, `../foo`, absolut). */
export function resolveRoot(given?: string): string {
  if (!given) return repoRoot();
  return path.resolve(process.cwd(), given);
}

// ==========================================
// 1. SCAN (Index Lifecycle: normal, rebuild, clean, watch)
// ==========================================
program
  .command("scan")
  .description("Index repository (--rebuild, --clean, --watch)")
  .option("--rebuild", "rebuild index from scratch (recover from corrupt index)")
  .option("--clean", "remove local index directory (.scopecairn)")
  .option("--watch", "watch repository files and auto-refresh index in background")
  .option("--debounce <ms>", "debounce time in milliseconds for watch mode (default 300)", intArg)
  .option("--changed-only", "hanya proses file yang berubah menurut git (+ file baru belum terindeks)")
  .option("--lsp", "deteksi dan resolusi simbol via LSP opsional (typescript-language-server/gopls/pyright/rust-analyzer)")
  .option("--json", "output results as JSON")
  .action((opts: { rebuild?: boolean; clean?: boolean; watch?: boolean; debounce?: number; changedOnly?: boolean; lsp?: boolean; json?: boolean }) =>
    cmdScan(repoRoot(), opts)
  );

// ==========================================
// 2. CONTEXT (AI Agent Task Intelligence)
// ==========================================
program
  .command("context [task]")
  .description("Main entry point: auto-refresh + classify + relevant context + scope")
  .option("--escalate", "force full COMPLEX context")
  .option("--no-refresh", "skip incremental refresh (debugging/benchmark)")
  .option("--mode <mode>", "agent mode: NORMAL|FAST|SAFE|AUDIT", "NORMAL")
  .option("--max-tokens <n>", "potong konteks secara prioritas agar estimasi muat N token (≈ char/4)", intArg)
  .option("--no-history", "lewati bagian Analogi riwayat")
  .option("--with-diff", "tambahkan ringkasan diff pada Analogi riwayat")
  .option("--no-rules", "lewati bagian Project Rules (default)")
  .option("--with-rules", "sertakan bagian Project Rules (AGENTS.md)")
  .option("--with-guard", "sertakan bagian Task Guard & Definition of Done")
  .option("--with-bodies", "paksa sertakan micro-excerpt kode untuk simbol HIGH teratas")
  .option("--no-bodies", "lewati micro-excerpt kode otomatis")
  .option("--knowledge", "explain mode untuk knowledge agent: tanpa Scope/Guard coding")
  .option("--json", "output results as JSON")
  .option("--explain", "print score breakdown table per symbol (wSeed*seed, prox, cent, recency, cochange, verified)")
  .option("--format <fmt>", "output format: brief|table|tree|mermaid (default markdown)")
  .option("--from-diff", "ambil file yang berubah di git (vs HEAD atau --base) sebagai seed otomatis")
  .option("--base <ref>", "base ref untuk --from-diff (mis. origin/main)")
  .option(
    "--anchor <paths>",
    "file/folder titik awal pilihan agent, pisah koma atau ulangi (lihat `scopecairn map`)",
    (v: string, prev: string[] = []) => [...prev, ...v.split(",").filter(Boolean)]
  )
  .action((task: string | undefined, opts: { escalate?: boolean; noRefresh?: boolean; mode?: "NORMAL" | "FAST" | "SAFE" | "AUDIT"; maxTokens?: number; noHistory?: boolean; withDiff?: boolean; noRules?: boolean; withRules?: boolean; withGuard?: boolean; withBodies?: boolean; bodies?: boolean; knowledge?: boolean; json?: boolean; explain?: boolean; format?: string; fromDiff?: boolean; base?: string; anchor?: string[] }) =>
    cmdContext(repoRoot(), task ?? "", opts)
  );

program
  .command("map [dir]")
  .description("Compact code map (1 line/file) for agents to pick --anchor files")
  .action((dir: string | undefined) => cmdMap(repoRoot(), dir));

// ==========================================
// 3. IMPACT (Blast Radius & Test Selection)
// ==========================================
program
  .command("impact <target>")
  .description("Change impact analysis: direct, indirect, tests, UI, and APIs (--run-tests, --tests)")
  .option("--run-tests", "execute the affected test runner command directly")
  .option("--tests", "only list test files affected by the change target")
  .option("--no-refresh", "skip incremental refresh (debugging/benchmark)")
  .option("--json", "output results as JSON")
  .option("--repos [list]", "blast radius lintas repo: daftar path koma (tanpa nilai = baca .scopecairn/repos.yml)")
  .action((target: string, opts: { noRefresh?: boolean; json?: boolean; repos?: string | boolean; runTests?: boolean; tests?: boolean }) =>
    cmdImpact(repoRoot(), target, { ...opts, testsOnly: opts.tests })
  );

// ==========================================
// 4. GRAPH (Inspection, Shortest Path, Export)
// ==========================================
program
  .command("graph [symbol]")
  .description("Show relations of a symbol, shortest call path (--to), or export (--export)")
  .option("--to <target>", "show shortest call/dependency path to target symbol")
  .option("--export <fmt>", "export codebase graph (mermaid|graphml|dot|json)")
  .option("--out <path>", "output file for export")
  .option("--budget <n>", "export budget: node cap (default 500)", intArg)
  .option("--json", "output results as JSON")
  .action((symbol: string | undefined, opts: { json?: boolean; to?: string; export?: string; out?: string; budget?: number }) =>
    cmdGraph(repoRoot(), symbol, opts)
  );

// ==========================================
// 5. VERIFY (Safety Guard, Diff, Architecture)
// ==========================================
program
  .command("verify")
  .description("Pre-commit guard: check protected files, task scope, cycles, and test gate (--diff, --arch, --test-gate)")
  .option("--diff", "structural symbol-level diff of working tree vs HEAD")
  .option("--arch", "check architectural layer rules and import boundaries")
  .option("--dod", "check Definition of Done items that can be verified mechanically")
  .option("--test-gate", "run testing gate: weakened tests detection, changed-line coverage, and optional Stryker mutation")
  .option("--coverage-threshold <n>", "minimum changed-line coverage percentage (default 80 from .scopecairn/config.yml)", intArg)
  .option("--mutation", "enable Stryker mutation check on changed files (optional, slow)")
  .option("--mutation-threshold <n>", "minimum Stryker mutation score percentage (default 60)", intArg)
  .option("--run-coverage", "execute Vitest/Jest with --coverage before evaluating changed-line coverage")
  .option("--run-mutation", "execute Stryker mutation runner directly on changed files")
  .option("--pr-risk", "hitung PR risk agregat (protected/cycle/fan-in) vs --base (default origin/main) + SARIF")
  .option("--sarif", "cetak laporan SARIF v2.1.0 (secrets/protected/cycles/scope/--arch/--test-gate/--pr-risk)")
  .option("--init", "generate initial .scopecairn/arch.json configuration template (with --arch)")
  .option("--task <task>", "task description to check scope creep against")
  .option("--base <ref>", "compare against a base ref (e.g. main, origin/main, HEAD~3) to include committed changes")
  .option("--strict", "fail if any changes fall outside task scope (default)", true)
  .option("--no-strict", "allow changes outside task scope (warning only)")
  .option("--json", "output results as JSON")
  .option("--no-refresh", "skip index auto-refresh")
  .action(
    (opts: {
      task?: string;
      strict?: boolean;
      json?: boolean;
      noRefresh?: boolean;
      diff?: boolean;
      arch?: boolean;
      init?: boolean;
      dod?: boolean;
      base?: string;
      testGate?: boolean;
      coverageThreshold?: number;
      mutation?: boolean;
      mutationThreshold?: number;
      runCoverage?: boolean;
      runMutation?: boolean;
      prRisk?: boolean;
      sarif?: boolean;
    }) => cmdVerify(repoRoot(), opts)
  );

// ==========================================
// 6. STATUS (Health Check & Diagnostics)
// ==========================================
program
  .command("status")
  .description("Show index status, health diagnostics (--doctor), and dashboard (--html)")
  .option("--doctor", "check integration and adapter health")
  .option("--verbose", "print adapter/graph errors to stderr as well (with --doctor)")
  .option("--html", "generate a local HTML dashboard into .scopecairn/dashboard.html")
  .option("--usage", "local usage & compliance report (invocations, closed loop)")
  .option("--out <path>", "output file for dashboard HTML")
  .option("--json", "output results as JSON")
  .action((opts: { doctor?: boolean; verbose?: boolean; html?: boolean; usage?: boolean; out?: string; json?: boolean }) =>
    cmdStatus(repoRoot(), opts)
  );

// ==========================================
// Helper & Setup Commands
// ==========================================
program
  .command("init [path]")
  .description("Initial indexing + Skill, Workflow, agent skills (never touches AGENTS.md)")
  .option("--agents <list>", "agent targets: comma list from claude,cursor,windsurf,copilot,kiro,opencode,qoder,codex,gemini, or 'all'")
  .option("--hooks", "install git pre-commit verification guard (.git/hooks/pre-commit)")
  .option("--ci", "write .github/workflows/scopecairn.yml (verify --test-gate --base origin/main)")
  .action((targetPath: string | undefined, opts: { agents?: string; hooks?: boolean; ci?: boolean }) =>
    cmdInit(resolveRoot(targetPath), opts)
  );

program
  .command("read")
  .argument("<kind>", "what to read (symbol)")
  .argument("<names...>", "symbol name(s)")
  .description("Read a symbol's source excerpt (not the whole file; multiple names supported)")
  .option("--json", "output results as JSON")
  .option("--full", "return whole file instead of excerpt")
  .option("--with-callers", "list incoming callers for each symbol")
  .action((kind: string, names: string[], opts: { json?: boolean; full?: boolean; withCallers?: boolean }) => cmdRead(repoRoot(), kind, names, opts));

program
  .command("decide [text]")
  .description("Catat keputusan arsitektur ke .scopecairn/decisions.md (tanpa argumen: tampilkan daftar)")
  .option(
    "-s, --scope <paths>",
    "batasi keputusan ke path/folder tertentu (pisah koma atau ulangi)",
    (v: string, prev: string[] = []) => [
      ...prev,
      ...v.split(",").map((s) => s.trim()).filter(Boolean),
    ]
  )
  .option("--json", "output results as JSON")
  .action((text: string | undefined, opts: { scope?: string[]; json?: boolean }) => cmdDecide(repoRoot(), text, opts));

program
  .command("reuse <query>")
  .description("Find existing similar functions or classes from the graph before creating new ones")
  .option("--limit <n>", "maximum number of candidates to return (default 10)", intArg)
  .option("--no-refresh", "skip incremental refresh")
  .option("--json", "output results as JSON")
  .action((query: string, opts: { limit?: number; noRefresh?: boolean; refresh?: boolean; json?: boolean }) =>
    cmdReuse(repoRoot(), query, opts)
  );

program
  .command("dead")
  .description("Report symbols and files with no incoming edges (excluding entrypoints, tests, routes, Protected)")
  .option("--confidence <level>", "minimum confidence filter: high|medium|low (default low)")
  .option("--no-refresh", "skip incremental refresh")
  .option("--json", "output results as JSON")
  .action((opts: { confidence?: "high" | "medium" | "low"; noRefresh?: boolean; refresh?: boolean; json?: boolean }) =>
    cmdDead(repoRoot(), opts)
  );

program
  .command("deps")
  .description("List manifest dependencies and flag unused candidates (package.json, pyproject.toml, go.mod, Cargo.toml)")
  .option("--no-refresh", "skip incremental refresh")
  .option("--json", "output results as JSON")
  .action((opts: { noRefresh?: boolean; refresh?: boolean; json?: boolean }) =>
    cmdDeps(repoRoot(), opts)
  );

const sessionCmd = program
  .command("session")
  .description("Save or load working session state (.scopecairn/session.md, max 4,000 chars)");

sessionCmd
  .command("save [content]")
  .description("Atomically save session state (.scopecairn/session.md, rejects >4,000 chars or secrets)")
  .option("-w, --working <text>", "sedang dikerjakan (what is currently being worked on)")
  .option("-d, --decisions <text>", "keputusan (decisions made during session)")
  .option("-n, --next <text>", "langkah berikutnya (next steps)")
  .option("-b, --blockers <text>", "blocker (current blockers)")
  .option(
    "-f, --files <paths>",
    "file penting (important files, comma-separated or repeated)",
    (v: string, prev: string[] = []) => [
      ...prev,
      ...v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ]
  )
  .option("--file <path>", "read session markdown from file")
  .option("--json", "output results as JSON")
  .action(
    (
      content: string | undefined,
      opts: {
        working?: string;
        decisions?: string;
        next?: string;
        blockers?: string;
        files?: string[];
        file?: string;
        json?: boolean;
      }
    ) => cmdSessionSave(repoRoot(), { ...opts, content })
  );

sessionCmd
  .command("load")
  .description("Load saved session and report commits/files changed since last save")
  .option("--json", "output results as JSON")
  .action((opts: { json?: boolean }) => cmdSessionLoad(repoRoot(), opts));

program
  .command("benchmark", { hidden: true })
  .description("Multi-suite evaluation: retrieval, longmem, history, impact, guard")
  .option("--suite <name>", "all | retrieval | longmem | history | impact | guard", "all")
  .option("--tune", "grid search bobot FR-05")
  .option("--no-refresh", "skip incremental refresh (debugging/benchmark)")
  .option("--json", "JSON output")
  .action((opts: { suite?: string; tune?: boolean; noRefresh?: boolean; json?: boolean }) =>
    cmdBenchmark(repoRoot(), opts)
  );

program
  .command("update", { hidden: true })
  .description("[Deprecated: gunakan `npm i -g scopecairn@latest`] Update scopecairn dari npm registry")
  .option("--check", "hanya cek versi terbaru tanpa menginstall")
  .action((opts: { check?: boolean }) => cmdUpdate(opts));

// ==========================================
// Hidden Aliases (tetap berfungsi, tidak tampil di --help)
// ==========================================
program
  .command("rebuild", { hidden: true })
  .description("[Alias: `scopecairn scan --rebuild`] Rebuild index from scratch")
  .action(() => cmdScan(repoRoot(), { rebuild: true }));

program
  .command("clean", { hidden: true })
  .description("[Alias: `scopecairn scan --clean`] Remove local index (.scopecairn)")
  .action(() => cmdScan(repoRoot(), { clean: true }));

program
  .command("watch", { hidden: true })
  .description("[Alias: `scopecairn scan --watch`] Watch files and refresh index automatically")
  .option("--debounce <ms>", "debounce time in milliseconds (default 300)", intArg)
  .action((opts: { debounce?: number }) => cmdScan(repoRoot(), { watch: true, debounce: opts.debounce }));

program
  .command("doctor", { hidden: true })
  .description("[Alias: `scopecairn status --doctor`] Check integration health")
  .option("--verbose", "print adapter/graph errors to stderr as well")
  .action((opts: { verbose?: boolean }) => cmdStatus(repoRoot(), { doctor: true, verbose: opts.verbose }));

program
  .command("dashboard", { hidden: true })
  .description("[Alias: `scopecairn status --html`] Generate local HTML dashboard")
  .option("--out <path>", "output file")
  .action((opts: { out?: string }) => cmdStatus(repoRoot(), { html: true, out: opts.out }));

program
  .command("test-select <target>", { hidden: true })
  .description("[Alias: `scopecairn impact <target> --run-tests`] List and run affected tests")
  .option("--run", "execute the affected test runner command directly")
  .option("--json", "output results as JSON")
  .action((target: string, opts: { run?: boolean; json?: boolean }) => cmdTestSelect(repoRoot(), target, opts));

program
  .command("path <from> <to>", { hidden: true })
  .description("[Alias: `scopecairn graph <from> --to <to>`] Shortest call path between symbols")
  .option("--json", "output results as JSON")
  .action((from: string, to: string, opts: { json?: boolean }) => cmdPath(repoRoot(), from, to, opts));

program
  .command("export", { hidden: true })
  .description("[Alias: `scopecairn graph --export <fmt>`] Export codebase graph")
  .option("--format <fmt>", "export format", "mermaid")
  .option("--out <path>", "output file (default .scopecairn/graph.<ext>)")
  .option("--budget <n>", "export budget: node cap (default 500)", intArg)
  .action((opts: { format: string; out?: string; budget?: number }) => cmdExport(repoRoot(), opts.format, opts.out, opts.budget));

program
  .command("diff", { hidden: true })
  .description("[Alias: `scopecairn verify --diff`] Structural symbol-level diff vs HEAD")
  .option("--json", "output results as JSON")
  .action((opts: { json?: boolean }) => cmdDiff(repoRoot(), opts));

program
  .command("arch-check", { hidden: true })
  .description("[Alias: `scopecairn verify --arch`] Check architectural layer rules")
  .option("--init", "generate initial .scopecairn/arch.json configuration template")
  .option("--json", "output results as JSON")
  .action((opts: { init?: boolean; json?: boolean }) => cmdArchCheck(repoRoot(), opts));

program
  .command("history <task>", { hidden: true })
  .description("[Alias: `scopecairn context \"<task>\"`] Find analog commits for task")
  .option("--limit <n>", "jumlah analog (default 3, maks 10)", intArg)
  .option("--json", "output results as JSON")
  .option("--no-refresh", "skip incremental refresh (debugging/benchmark)")
  .option("--with-diff", "tambahkan ringkasan diff per analog")
  .action((task: string, opts: { limit?: number; json?: boolean; noRefresh?: boolean; withDiff?: boolean }) =>
    cmdHistory(repoRoot(), task, opts)
  );

registerAgentCommands(program, repoRoot);

// Tanpa catch, penolakan dari async handler menjadi unhandled rejection:
// Node 20+ mencetak stack mentah berisi path absolut. Tangani di sini agar
// pesan ke pengguna tetap singkat dan exit code eksplisit.
program.parseAsync(process.argv).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`scopecairn: ${message}`);
  process.exitCode = 1;
});
