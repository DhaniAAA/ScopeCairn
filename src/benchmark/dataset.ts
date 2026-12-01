// Dataset benchmark Code Retrieval & Localization (n=100, terkategori ala SWE-bench / BEIR):
// mencakup direct, multihop, vocab_mismatch (bahasa natural/ID), typo (fuzzy), dan config_adapter.

export type BenchmarkCategory =
  | "direct"
  | "multihop"
  | "vocab_mismatch"
  | "typo"
  | "config_adapter";

export interface BenchmarkTask {
  task: string;
  expected: string[];
  category: BenchmarkCategory;
}

export const BENCHMARK_TASKS: BenchmarkTask[] = [
  // --- 1..27: Core tasks ---
  {
    task: "Add ranking weight configuration",
    expected: ["src/retrieval/retrieve.ts", "src/retrieval/config.ts"],
    category: "multihop",
  },
  {
    task: "Change impact analysis for a file",
    expected: ["src/commands/impact.ts", "src/graph.ts"],
    category: "multihop",
  },
  {
    task: "Task scope required optional protected files",
    expected: ["src/scope/scope.ts", "src/scope/protected.ts"],
    category: "multihop",
  },
  {
    task: "Generate AGENTS.md skill workflow on init",
    expected: ["src/commands/init.ts", "src/integrate/templates.ts"],
    category: "multihop",
  },
  {
    task: "Repository scanner ignore rules",
    expected: ["src/scanner.ts", "src/ignore.ts"],
    category: "multihop",
  },
  {
    task: "Symbol extraction typescript functions classes",
    expected: ["src/extract/treeSitter.ts", "src/extract/types.ts"],
    category: "direct",
  },
  {
    task: "Invocation logging compliance rate",
    expected: ["src/invocations.ts", "src/commands/status.ts"],
    category: "multihop",
  },
  {
    task: "Upgrade dependencies in package json",
    expected: ["package.json", "src/commands/deps.ts"],
    category: "config_adapter",
  },
  {
    task: "Read symbol source excerpt",
    expected: ["src/commands/read.ts", "src/graph.ts"],
    category: "direct",
  },
  {
    task: "Git recency co-change signals ranking",
    expected: ["src/retrieval/git.ts", "src/retrieval/retrieve.ts"],
    category: "multihop",
  },
  {
    task: "Complexity classifier simple versus complex",
    expected: ["src/retrieval/classify.ts", "src/retrieval/contextBuilder.ts"],
    category: "direct",
  },
  {
    task: "Health check integration files prefix",
    expected: ["src/commands/doctor.ts", "src/integrate/detect.ts"],
    category: "multihop",
  },
  {
    task: "Django routes models registration",
    expected: ["src/adapters/django.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "Nestjs routes injectables",
    expected: ["src/adapters/nestjs.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "Watch command file changes",
    expected: ["src/commands/watch.ts", "src/scanner.ts"],
    category: "direct",
  },
  {
    task: "Architecture check layer rules",
    expected: ["src/commands/archcheck.ts"],
    category: "direct",
  },
  {
    task: "Diff breaking change detection",
    expected: ["src/commands/diff.ts"],
    category: "direct",
  },
  {
    task: "Verify protected scope cycles",
    expected: ["src/commands/verify.ts", "src/scope/protected.ts"],
    category: "multihop",
  },
  {
    task: "Visual graph HTML explorer",
    expected: ["src/graph/visual.ts", "src/graph/clusters.ts"],
    category: "direct",
  },
  {
    task: "Tokenizer stemming plural forms",
    expected: ["src/retrieval/tokenize.ts", "src/retrieval/symbolIndex.ts"],
    category: "direct",
  },
  {
    task: "Fastify routes handlers registration",
    expected: ["src/adapters/fastify.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "Rails routes resources mapping",
    expected: ["src/adapters/rails.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "Watch debounce file watcher refresh",
    expected: ["src/commands/watch.ts", "src/refresh.ts"],
    category: "multihop",
  },
  {
    task: "Dependencies unused detection manifests",
    expected: ["src/commands/deps.ts"],
    category: "config_adapter",
  },
  {
    task: "Verify PR risk aggregate fan-in",
    expected: ["src/commands/verify.ts"],
    category: "direct",
  },
  {
    task: "LSP detection scan optional",
    expected: ["src/extract/lsp.ts", "src/commands/scan.ts"],
    category: "direct",
  },
  {
    task: "Doctor status health check cache",
    expected: ["src/commands/doctor.ts", "src/commands/status.ts"],
    category: "multihop",
  },

  // --- 28..50: Extended suite (new features, adapters, vocab mismatch, typo) ---
  {
    task: "Secret scanner allowlist inline suppression",
    expected: ["src/scope/secrets.ts", "src/retrieval/config.ts"],
    category: "direct",
  },
  {
    task: "Weakened test gate coverage mutation Stryker",
    expected: ["src/scope/testGate.ts", "src/commands/verify.ts"],
    category: "direct",
  },
  {
    task: "Dead code confidence filter unreferenced symbols",
    expected: ["src/commands/dead.ts"],
    category: "direct",
  },
  {
    task: "Reuse signature similarity arity search",
    expected: ["src/commands/reuse.ts"],
    category: "direct",
  },
  {
    task: "Session save load working state git drift",
    expected: ["src/commands/session.ts", "src/retrieval/gitChanged.ts"],
    category: "multihop",
  },
  {
    task: "Path scoped architectural decisions markdown",
    expected: ["src/decisions.ts", "src/commands/decide.ts"],
    category: "direct",
  },
  {
    task: "Monorepo workspaces tsconfig paths resolver",
    expected: ["src/workspace.ts", "src/indexer.ts"],
    category: "config_adapter",
  },
  {
    task: "Parallel tree sitter parsing worker threads",
    expected: ["src/extract/parallel.ts", "src/extract/parseWorker.ts"],
    category: "direct",
  },
  {
    task: "Ollama semantic embeddings cosine RRF fusion",
    expected: ["src/retrieval/embeddings.ts", "src/retrieval/retrieve.ts"],
    category: "multihop",
  },
  {
    task: "Auto glossary extraction from commits and docstrings",
    expected: ["src/retrieval/autoGlossary.ts", "src/retrieval/retrieve.ts"],
    category: "direct",
  },
  {
    task: "Spring Java controller GetMapping routes",
    expected: ["src/adapters/spring.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "Laravel PHP routes controller adapter",
    expected: ["src/adapters/laravel.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "Golang HTTP Gin Echo Chi routes",
    expected: ["src/adapters/golang.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "HTTP client fetch axios CALLS_API route matching",
    expected: ["src/adapters/apiCalls.ts"],
    category: "config_adapter",
  },
  {
    task: "Closed loop verified task learning analogs",
    expected: ["src/retrieval/verified.ts", "src/commands/verify.ts"],
    category: "multihop",
  },
  {
    task: "Compact code map anchor directory listing",
    expected: ["src/commands/map.ts"],
    category: "direct",
  },
  {
    task: "Tarjan strongly connected circular dependency cycles",
    expected: ["src/graph/cycles.ts"],
    category: "direct",
  },
  {
    task: "PageRank betweenness centrality node metrics",
    expected: ["src/graph/metrics.ts"],
    category: "direct",
  },
  // Vocabulary mismatch (natural / Indonesian conceptual queries)
  {
    task: "deteksi kebocoran kunci rahasia dan token di diff",
    expected: ["src/scope/secrets.ts"],
    category: "vocab_mismatch",
  },
  {
    task: "penghematan byte dan token konteks penggunaan",
    expected: ["src/usage.ts", "src/commands/dashboard.ts"],
    category: "vocab_mismatch",
  },
  {
    task: "sejarah kepemilikan file bus factor penulis terbanyak",
    expected: ["src/archaeology.ts"],
    category: "vocab_mismatch",
  },
  // Typo / fuzzy resilience
  {
    task: "tkenizer steming plurl",
    expected: ["src/retrieval/tokenize.ts"],
    category: "typo",
  },
  {
    task: "embdding cosin fusion",
    expected: ["src/retrieval/embeddings.ts"],
    category: "typo",
  },
  // --- 51..100: Extended n=100 coverage across adapters, commands, graph, scope & retrieval ---
  {
    task: "Express router app get post route extraction",
    expected: ["src/adapters/express.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "FastAPI Python decorator APIRouter routes",
    expected: ["src/adapters/fastapi.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "Prisma schema model relations datasource parser",
    expected: ["src/adapters/prisma.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "Drizzle pgTable sqliteTable relational queries",
    expected: ["src/adapters/drizzle.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "SQLAlchemy Base mapped_column foreign key models",
    expected: ["src/adapters/sqlalchemy.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "Vue SFC script setup template components",
    expected: ["src/adapters/vue.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "Nextjs app router page middleware server action",
    expected: ["src/adapters/nextjs.ts", "src/adapters/index.ts"],
    category: "config_adapter",
  },
  {
    task: "SQLite openDb schema migrations tables pragma",
    expected: ["src/db.ts"],
    category: "direct",
  },
  {
    task: "Tree-sitter WASM grammar loader language parser",
    expected: ["src/treesitter.ts", "src/languages.ts"],
    category: "direct",
  },
  {
    task: "Multi-language extension mapping detection",
    expected: ["src/languages.ts"],
    category: "direct",
  },
  {
    task: "Louvain community detection file clustering",
    expected: ["src/graph/clusters.ts"],
    category: "direct",
  },
  {
    task: "Graphviz DOT Mermaid JSON graph export",
    expected: ["src/graph/export.ts", "src/commands/graph.ts"],
    category: "direct",
  },
  {
    task: "Unified HTML health dashboard renderer",
    expected: ["src/commands/dashboard.ts", "src/usage.ts"],
    category: "direct",
  },
  {
    task: "Context prompt builder sections pruning markdown",
    expected: ["src/retrieval/contextBuilder.ts"],
    category: "direct",
  },
  {
    task: "FTS5 symbol index trigram fallback search",
    expected: ["src/retrieval/symbolIndex.ts"],
    category: "direct",
  },
  {
    task: "CLI commander program command options registration",
    expected: ["src/cli.ts"],
    category: "direct",
  },
  {
    task: "Definition of done checklist report",
    expected: ["src/scope/dod.ts"],
    category: "direct",
  },
  {
    task: "Task scope guard violation warning",
    expected: ["src/scope/guard.ts", "src/scope/taskScope.ts"],
    category: "direct",
  },
  {
    task: "Active task scope resolution from DB",
    expected: ["src/scope/taskScope.ts", "src/scope/scope.ts"],
    category: "direct",
  },
  {
    task: "AGENTS.md project rules markdown reader",
    expected: ["src/scope/agentsmd.ts"],
    category: "direct",
  },
  {
    task: "Structured error logger silent failures",
    expected: ["src/log.ts"],
    category: "direct",
  },
  {
    task: "Git diff changed files symbols seed",
    expected: ["src/retrieval/gitChanged.ts", "src/commands/context.ts"],
    category: "direct",
  },
  {
    task: "Commit history FTS search indexing",
    expected: ["src/retrieval/history/index.ts", "src/retrieval/history/search.ts"],
    category: "direct",
  },
  {
    task: "Git log commit subject file extractor",
    expected: ["src/retrieval/history/extractor.ts"],
    category: "direct",
  },
  {
    task: "Co-change commit history search analogs",
    expected: ["src/retrieval/history/search.ts", "src/commands/history.ts"],
    category: "direct",
  },
  {
    task: "Graph neighbor traversal path BFS",
    expected: ["src/graph.ts", "src/commands/path.ts"],
    category: "direct",
  },
  {
    task: "Shortest dependency path between two symbols",
    expected: ["src/commands/path.ts", "src/graph.ts"],
    category: "direct",
  },
  {
    task: "Selective test execution for changed file",
    expected: ["src/commands/testselect.ts", "src/scope/testGate.ts"],
    category: "direct",
  },
  {
    task: "Project onboarding orientation overview summary",
    expected: ["src/commands/orientasi.ts"],
    category: "direct",
  },
  {
    task: "Export context bundle markdown json stdout",
    expected: ["src/commands/export.ts"],
    category: "direct",
  },
  {
    task: "Deprecated update command npm install notice",
    expected: ["src/commands/update.ts"],
    category: "direct",
  },
  {
    task: "Token savings byte usage tracker SQLite",
    expected: ["src/usage.ts"],
    category: "direct",
  },
  {
    task: "Git file archaeology author ownership bus factor",
    expected: ["src/archaeology.ts"],
    category: "direct",
  },
  {
    task: "Agent matrix installer Claude Cursor Windsurf Codex Gemini",
    expected: ["src/integrate/matrix.ts", "src/integrate/install.ts"],
    category: "multihop",
  },
  {
    task: "Extract index orchestrate symbol relationships",
    expected: ["src/extract/index.ts", "src/indexer.ts"],
    category: "multihop",
  },
  {
    task: "Benchmark dataset report runner multi-suite",
    expected: ["src/benchmark/run.ts", "src/benchmark/report.ts"],
    category: "multihop",
  },
  {
    task: "LongMemEval synthetic memory abstention benchmark",
    expected: ["src/benchmark/longmem.ts", "src/commands/benchmark.ts"],
    category: "multihop",
  },
  {
    task: "Impact guard security benchmark suites",
    expected: ["src/benchmark/suites.ts", "src/benchmark/report.ts"],
    category: "multihop",
  },
  {
    task: "History leave-one-out benchmark evaluation",
    expected: ["src/benchmark/history.ts", "src/retrieval/history/search.ts"],
    category: "multihop",
  },
  {
    task: "Scan CLI progress incremental refresh DB",
    expected: ["src/commands/scan.ts", "src/refresh.ts"],
    category: "multihop",
  },
  {
    task: "Context command diff anchor token budget",
    expected: ["src/commands/context.ts", "src/retrieval/contextBuilder.ts"],
    category: "multihop",
  },
  {
    task: "Agents list enable remove integration CLI",
    expected: ["src/commands/agents.ts", "src/integrate/install.ts"],
    category: "multihop",
  },
  {
    task: "Verify pre-commit hook git base branch check",
    expected: ["src/commands/verify.ts", "src/commands/init.ts"],
    category: "multihop",
  },
  {
    task: "cari kode mati simbol yatim tidak pernah dipanggil",
    expected: ["src/commands/dead.ts"],
    category: "vocab_mismatch",
  },
  {
    task: "cegah duplikasi fungsi cek kemiripan signature",
    expected: ["src/commands/reuse.ts"],
    category: "vocab_mismatch",
  },
  {
    task: "pantau perubahan file otomatis realtime background",
    expected: ["src/commands/watch.ts", "src/refresh.ts"],
    category: "vocab_mismatch",
  },
  {
    task: "simpan lanjutkan ringkasan sesi kerja agent",
    expected: ["src/commands/session.ts"],
    category: "vocab_mismatch",
  },
  {
    task: "catat keputusan arsitektur per folder modul",
    expected: ["src/decisions.ts", "src/commands/decide.ts"],
    category: "vocab_mismatch",
  },
  {
    task: "retrival config weightss",
    expected: ["src/retrieval/config.ts", "src/retrieval/retrieve.ts"],
    category: "typo",
  },
  {
    task: "protectd scret scaner diff",
    expected: ["src/scope/protected.ts", "src/scope/secrets.ts"],
    category: "typo",
  },
];
