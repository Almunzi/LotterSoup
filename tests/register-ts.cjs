const fs = require("node:fs");
const ts = require("typescript");
const { registerHooks } = require("node:module");
registerHooks({
  resolve(name, context, next) {
    if (name === "server-only") return { shortCircuit: true, url: "node:events" };
    return next(name, context);
  },
});
require.extensions[".ts"] = (mod, filename) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    filename,
  );

require("react").cache ??= (fn) => fn;
