import { test } from "node:test";
import assert from "node:assert/strict";
import { localUrl, packageManager, webRun } from "../src/services/git/preview.ts";

test("a web project: a framework or an index.html with a dev or start script, or an index.html alone", () => {
  const pkg = (o: object) => JSON.stringify(o);
  assert.deepEqual(webRun(pkg({ scripts: { dev: "vite", start: "x" }, devDependencies: { vite: "^7" } }), ["package.json"]), { script: "dev" });
  assert.deepEqual(webRun(pkg({ scripts: { start: "python3 -m http.server 8080" } }), ["index.html", "package.json"]), { script: "start" }); // a static site
  assert.deepEqual(webRun(null, ["index.html"]), { static: true });
  assert.equal(webRun(pkg({ scripts: { dev: "tsx src/cli.ts" }, dependencies: { commander: "1" } }), ["package.json"]), null); // a CLI
  assert.equal(webRun("{not json", ["package.json"]), null);
});

test("the lockfile names the package manager", () => {
  assert.equal(packageManager(["package.json", "pnpm-lock.yaml"]), "pnpm");
  assert.equal(packageManager(["yarn.lock"]), "yarn");
  assert.equal(packageManager(["package.json"]), "npm");
});

test("the first local address a server prints, colours stripped, 0.0.0.0 and [::] as localhost", () => {
  assert.equal(localUrl("  \x1b[32m➜\x1b[39m  Local:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m\n"), "http://localhost:5173/");
  assert.equal(localUrl("ready - started server on http://0.0.0.0:3000"), "http://localhost:3000");
  assert.equal(localUrl("Serving HTTP on :: port 8080 (http://[::]:8080/) ..."), "http://localhost:8080/");
  assert.equal(localUrl("compiling…"), null);
});
