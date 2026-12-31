// Loaded before every Node test file (`node --test --import`, see run-node-tests.sh).
// A write under one of the machine's real folders (FORGE_REAL_DIRS_GUARD, a list
// separated by ":", kept by isolate-env.sh before the cut) throws in the test that
// made it, so the suite fails with that test's name. The check after the run stays
// as a net for what this does not see (a child program, a stream opened elsewhere).
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { resolve, sep } from "node:path";

const dirs = (process.env.FORGE_REAL_DIRS_GUARD ?? "").split(":").filter(Boolean).map((d) => resolve(d));
// The variable is the guard's own: nothing a test spawns needs it.
delete process.env.FORGE_REAL_DIRS_GUARD;

const real = (p) => {
  if (typeof p !== "string" && !(p instanceof URL) && !Buffer.isBuffer(p)) return false;
  const path = resolve(p instanceof URL ? p.pathname : p.toString());
  return dirs.some((d) => path === d || path.startsWith(d + sep));
};
const refuse = (name, p) => {
  throw new Error(`the test wrote under a real folder of the machine (${name}: ${String(p)}); set FORGE_HOME to a temporary folder`);
};

// Functions that write, with the positions of the paths they write to.
const writers = {
  writeFile: [0], appendFile: [0], mkdir: [0], rename: [0, 1], copyFile: [1], cp: [1],
  rm: [0], unlink: [0], rmdir: [0], symlink: [1], link: [1], truncate: [0], open: [0],
  mkdtemp: [0], createWriteStream: [0], chmod: [0], utimes: [0],
};
// `open` only writes with a write flag; reading is allowed.
const writes = (name, args) => name !== "open" || /[wa+]/.test(String(args[1] ?? "r"));

for (const [base, positions] of Object.entries(writers)) {
  for (const name of [base, base + "Sync"]) {
    const original = fs[name];
    if (typeof original !== "function") continue;
    fs[name] = function (...args) {
      if (writes(base, args)) for (const i of positions) if (real(args[i])) refuse(name, args[i]);
      return original.apply(this, args);
    };
  }
  const original = fs.promises[base];
  if (typeof original === "function") {
    fs.promises[base] = function (...args) {
      if (writes(base, args)) for (const i of positions) if (real(args[i])) refuse(base, args[i]);
      return original.apply(this, args);
    };
  }
}
syncBuiltinESMExports();
