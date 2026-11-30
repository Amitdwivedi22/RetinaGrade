import fs from "node:fs";
import path from "node:path";
import Module, { createRequire } from "node:module";
import ts from "typescript";

// Node 20 cannot import TSX. Compile in memory with the project's existing
// TypeScript dependency, keeping tests independent of a browser or build server.
const cache = new Map();

export function loadSource(file) {
  const requested = path.resolve(file);
  const filename = [requested, `${requested}.ts`, `${requested}.tsx`]
    .find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
  if (!filename) throw new Error(`Source not found: ${file}`);
  if (filename.endsWith(".css")) return {}; // Styles are compiled separately.
  if (cache.has(filename)) return cache.get(filename).exports;

  const sourceModule = new Module(filename);
  const requireDependency = createRequire(filename);
  cache.set(filename, sourceModule);
  sourceModule.filename = filename;
  sourceModule.paths = Module._nodeModulePaths(path.dirname(filename));
  sourceModule.require = (request) => {
    if (request.startsWith("@/")) return loadSource(path.resolve("src", request.slice(2)));
    if (request.startsWith(".")) return loadSource(path.resolve(path.dirname(filename), request));
    return requireDependency(request);
  };
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2017,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    fileName: filename,
  });
  sourceModule._compile(outputText, filename);
  return sourceModule.exports;
}
