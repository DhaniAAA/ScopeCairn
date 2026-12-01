import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareTreeSitter } from "../src/treesitter.js";
import { extractFile } from "../src/extract/index.js";
import { extractFilesParallel } from "../src/extract/parallel.js";

await prepareTreeSitter(["typescript", "tsx", "javascript", "python", "java", "go", "rust", "php", "c_sharp", "cpp", "c", "ruby", "html", "vue"]);

test("TypeScript mengabaikan panggilan dalam komentar dan memberi scope pemanggil yang benar", () => {
  const result = extractFile("src/a.ts", `export function outer() {\n  // ghost()\n  inner();\n}\nfunction inner() {}`);
  assert.ok(result.symbols.some((s) => s.name === "outer" && s.type === "function" && s.endLine === 4));
  assert.ok(result.relations.some((r) => r.from === "outer" && r.to === "inner" && r.rel === "CALLS"));
  assert.ok(!result.relations.some((r) => r.to === "ghost"));
});

test("TSX class, method, component dan import menggunakan AST", () => {
  const result = extractFile("src/a.tsx", `import React from "react";\nexport class Widget extends Base { run() { this.render(); } }\nexport function Card() { return <div />; }`);
  assert.ok(result.symbols.some((s) => s.name === "Widget" && s.type === "class"));
  assert.ok(result.symbols.some((s) => s.name === "run" && s.type === "method"));
  assert.ok(result.symbols.some((s) => s.name === "Card" && s.type === "component"));
  assert.ok(result.relations.some((r) => r.rel === "IMPORTS" && r.to === "react"));
});

test("Python mendeteksi method bersarang dan call di kelas", () => {
  const result = extractFile("src/a.py", `class Example:\n    def run(self):\n        helper()\n`);
  assert.ok(result.symbols.some((s) => s.name === "run" && s.type === "method"));
  assert.ok(result.relations.some((r) => r.from === "run" && r.to === "helper" && r.rel === "CALLS"));
});

test("Go import dan deklarasi fungsi terdeteksi", () => {
  const result = extractFile("src/a.go", `package main\nimport "fmt"\nfunc greet() { fmt.Println("hello") }`);
  assert.ok(result.symbols.some((s) => s.name === "greet" && s.type === "function"));
  assert.ok(result.relations.some((r) => r.rel === "IMPORTS" && r.to === "fmt"));
});

test("HTML dan Vue mengenali elemen id", () => {
  assert.ok(extractFile("index.html", `<div id="app"></div>`).symbols.some((s) => s.name === "app"));
  assert.ok(extractFile("Widget.vue", `<template><div id="root"></div></template>`).symbols.some((s) => s.name === "root"));
});

test("ekstraksi named import dan receiver call pada TypeScript", () => {
  const result = extractFile("src/a.ts", `
import { add, multiply as mul } from "./math";
import * as utils from "./utils";
import DefaultService from "./service";

export function calc() {
  add(1, 2);
  mul(2, 3);
  utils.format();
  DefaultService.run();
}
`);
  assert.ok(result.imports?.some((i) => i.localName === "add" && i.importedName === "add" && i.moduleSpecifier === "./math"));
  assert.ok(result.imports?.some((i) => i.localName === "mul" && i.importedName === "multiply" && i.moduleSpecifier === "./math"));
  assert.ok(result.imports?.some((i) => i.localName === "utils" && i.importedName === "*" && i.moduleSpecifier === "./utils"));
  assert.ok(result.imports?.some((i) => i.localName === "DefaultService" && i.importedName === "default" && i.moduleSpecifier === "./service"));

  assert.ok(result.relations.some((r) => r.from === "calc" && r.to === "add" && r.rel === "CALLS"));
  assert.ok(result.relations.some((r) => r.from === "calc" && r.to === "format" && r.receiver === "utils"));
});

test("ekstraksi named import pada Python", () => {
  const result = extractFile("src/a.py", `
from math_lib import add, multiply as mul
import os

def run():
    add(1, 2)
    os.getenv("KEY")
`);
  assert.ok(result.imports?.some((i) => i.localName === "add" && i.importedName === "add" && i.moduleSpecifier === "math_lib"));
  assert.ok(result.imports?.some((i) => i.localName === "mul" && i.importedName === "multiply" && i.moduleSpecifier === "math_lib"));
  assert.ok(result.imports?.some((i) => i.localName === "os" && i.importedName === "*" && i.moduleSpecifier === "os"));
  assert.ok(result.relations.some((r) => r.from === "run" && r.to === "getenv" && r.receiver === "os"));
});

test("ekstraksi import dan receiver pada Go", () => {
  const result = extractFile("src/a.go", `
package main
import (
    "fmt"
    mymath "example.com/math"
)

func run() {
    fmt.Println("hi")
    mymath.Compute()
}
`);
  assert.ok(result.imports?.some((i) => i.localName === "fmt" && i.moduleSpecifier === "fmt"));
  assert.ok(result.imports?.some((i) => i.localName === "mymath" && i.moduleSpecifier === "example.com/math"));
  assert.ok(result.relations.some((r) => r.from === "run" && r.to === "Println" && r.receiver === "fmt"));
  assert.ok(result.relations.some((r) => r.from === "run" && r.to === "Compute" && r.receiver === "mymath"));
});

for (const [path, source, expected] of [
  ["src/a.js", "function greet() { return ok(); }", "greet"],
  ["src/a.java", "class Hello { void greet() { ok(); } }", "greet"],
  ["src/a.rs", "fn greet() { ok(); }", "greet"],
  ["src/a.php", "<?php function greet() { ok(); }", "greet"],
  ["src/a.cs", "class Hello { void greet() { ok(); } }", "greet"],
  ["src/a.cpp", "void greet() { ok(); }", "greet"],
  ["src/a.c", "void greet() { ok(); }", "greet"],
  ["src/a.rb", "def greet; ok(); end", "greet"],
] as const) {
  test(`${path} mengekstrak deklarasi ${expected}`, () => {
    const result = extractFile(path, source);
    assert.ok(result.symbols.some((s) => s.name === expected && ["function", "method"].includes(s.type)), JSON.stringify(result));
  });
}

test("ekstraksi grouped imports pada Rust", () => {
  const result = extractFile("src/lib.rs", `use std::collections::{HashMap, HashSet as HSet};`);
  assert.ok(result.imports?.some((i) => i.localName === "HashMap" && i.importedName === "HashMap" && i.moduleSpecifier === "std::collections"));
  assert.ok(result.imports?.some((i) => i.localName === "HSet" && i.importedName === "HashSet" && i.moduleSpecifier === "std::collections"));
});

test("ekstraksi signature fungsi multi-baris menjaga parameter dan return type", () => {
  const result = extractFile("src/service.ts", `
export async function processPayment(
  userId: string,
  amount: number
): Promise<boolean> {
  return true;
}
`);
  const sym = result.symbols.find((s) => s.name === "processPayment");
  assert.ok(sym, "simbol processPayment harus diekstrak");
  assert.ok(sym.signature.includes("userId: string"), "signature harus memuat parameter multi-baris");
  assert.ok(sym.signature.includes("Promise<boolean>"), "signature harus memuat return type");
});

test("extractFilesParallel mengekstrak file TypeScript & Python lewat worker_threads identik dengan jalur sekuensial", async () => {
  const files = [
    { rel: "src/a.ts", content: `export function alpha(x: number): number { return beta(x); }\nfunction beta(n: number) { return n + 1; }\n` },
    { rel: "src/b.py", content: `def compute(v: int) -> int:\n    return v * 2\n` },
    { rel: "src/c.ts", content: `export class Service { run() { return true; } }\n` },
  ];
  const parallel = await extractFilesParallel(files, { forceWorker: true, concurrency: 2 });
  assert.equal(parallel.size, 3);
  for (const f of files) {
    const seq = extractFile(f.rel, f.content);
    const par = parallel.get(f.rel);
    assert.ok(par, `${f.rel} harus terekstrak`);
    assert.deepEqual(
      par.symbols.map((s) => `${s.type}:${s.name}`),
      seq.symbols.map((s) => `${s.type}:${s.name}`)
    );
  }
});

