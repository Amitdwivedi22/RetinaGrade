import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { builtinModules } from "node:module";
import ts from "typescript";
import { loadSource } from "./load-source.mjs";

test("frontend adapters retain validated correlation IDs without changing user-facing messages", async () => {
  const auth = loadSource("src/lib/auth/client.ts");
  const account = loadSource("src/lib/account/client.ts");
  const headerId = "8ef946a9-3f1d-4bba-9bc1-ec59f6a5a831";
  const bodyId = "37f79c01-608a-4e7f-8781-9f5df2bb3142";
  const original = globalThis.fetch;
  try {
    for (const [header, body, expected] of [[headerId, bodyId, headerId], [null, bodyId, bodyId], ["untrusted-header", bodyId, bodyId], [null, "invalid", undefined], [null, undefined, undefined]]) {
      globalThis.fetch = async () => Response.json({ error: { code: "TEST", message: "Safe failure.", requestId: body, fieldErrors: { displayName: "Required." } } }, { status: 503, headers: header ? { "X-Request-ID": header } : {} });
      await assert.rejects(auth.mutateAccount("/api/account/profile", "PATCH", {}), (error) => error instanceof auth.AccountRequestError && error.message === "Safe failure." && error.requestId === expected && error.fieldErrors.displayName === "Required.");
      await assert.rejects(account.accountRequest("/api/analyses"), (error) => error instanceof account.AccountRequestError && error.message === "Safe failure." && error.requestId === expected);
    }
    globalThis.fetch = async () => new Response("non-JSON private diagnostic", { status: 503, headers: { "X-Request-ID": headerId } });
    await assert.rejects(account.accountRequest("/api/analyses"), (error) => error.requestId === headerId && !error.message.includes("diagnostic"));
    globalThis.fetch = async () => Response.json({ error: { message: "Expired." } }, { status: 401, headers: { "X-Request-ID": headerId } });
    await assert.rejects(account.accountRequest("/api/analyses"), (error) => error.requestId === headerId && error.message === account.SESSION_EXPIRED_MESSAGE);
  } finally { globalThis.fetch = original; }
});

const compilerOptions = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve, paths: { "@/*": ["./src/*"] } };
const builtins = new Set(builtinModules.map((name) => name.replace(/^node:/, "")));

function clientGraph(root, entrypoints) {
  const options = { ...compilerOptions, baseUrl: root };
  const seen = new Set();
  function visit(filename) {
    filename = path.resolve(filename);
    if (seen.has(filename)) return;
    seen.add(filename);
    const relative = path.relative(root, filename).replaceAll(path.sep, "/");
    assert(!/^(src\/server\/|src\/generated\/prisma\/|config\/)/.test(relative), `Server code in client graph: ${relative}`);
    const source = fs.readFileSync(filename, "utf8");
    // Use TS import elision so type-only imports and re-exports are not runtime edges.
    const output = ts.transpileModule(source, { compilerOptions: options, fileName: filename }).outputText;
    const parsed = ts.createSourceFile(filename, output, ts.ScriptTarget.Latest, true, filename.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    function edge(specifier) {
      assert(specifier !== "server-only" && !specifier.startsWith("node:") && !builtins.has(specifier) && !specifier.startsWith("@prisma/") && specifier !== "prisma" && specifier !== "better-sqlite3" && specifier !== "sharp", `Server dependency in client graph: ${specifier}`);
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return;
      if (/\.(css|svg|png|jpg|ico)$/.test(specifier)) return;
      const resolved = ts.resolveModuleName(specifier, filename, options, ts.sys).resolvedModule;
      assert(resolved, `Unresolved runtime import: ${specifier} from ${relative}`);
      visit(resolved.resolvedFileName);
    }
    function walk(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) edge(node.moduleSpecifier.text);
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
        assert(node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0]), `Uninspectable runtime import in ${relative}`);
        edge(node.arguments[0].text);
      }
      ts.forEachChild(node, walk);
    }
    walk(parsed);
  }
  entrypoints.forEach(visit);
  return seen;
}

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? sourceFiles(path.join(directory, entry.name)) : /\.tsx?$/.test(entry.name) ? [path.join(directory, entry.name)] : []);
}

test("client runtime import graphs exclude server, configuration, Prisma and Node code", () => {
  const root = process.cwd();
  const entries = sourceFiles(path.join(root, "src")).filter((filename) => {
    if (filename.includes(`${path.sep}generated${path.sep}`)) return false;
    const parsed = ts.createSourceFile(filename, fs.readFileSync(filename, "utf8"), ts.ScriptTarget.Latest);
    return parsed.statements.some((node) => ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) && node.expression.text === "use client");
  });
  assert(entries.length > 0);
  assert(clientGraph(root, entries).size >= entries.length);
});

test("boundary check rejects transitive imports and permits type-only server references", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "retinagrade-import-guard-"));
  try {
    fs.mkdirSync(path.join(root, "src/server"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/server/private.ts"), "export const secret = 1; export type Safe = string;");
    fs.writeFileSync(path.join(root, "src/helper.ts"), 'export { secret } from "./server/private";');
    const entry = path.join(root, "src/client.ts");
    fs.writeFileSync(entry, '"use client"; export { secret } from "./helper";');
    assert.throws(() => clientGraph(root, [entry]), /Server code in client graph/);
    fs.writeFileSync(entry, '"use client"; import type { Safe } from "./server/private"; export const value: Safe = "safe";');
    assert.equal(clientGraph(root, [entry]).size, 1);
    fs.writeFileSync(entry, '"use client"; export { readFile } from "node:fs";');
    assert.throws(() => clientGraph(root, [entry]), /Server dependency in client graph/);
    fs.mkdirSync(path.join(root, "src/server/inference"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/server/inference/config.ts"), 'export const token = "server-only-test-token";');
    fs.writeFileSync(path.join(root, "src/helper.ts"), 'export { token } from "./server/inference/config";');
    fs.writeFileSync(entry, '"use client"; export { token } from "./helper";');
    assert.throws(() => clientGraph(root, [entry]), /Server code in client graph: src\/server\/inference\/config.ts/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
