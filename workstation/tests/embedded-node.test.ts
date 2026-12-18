// Le Node embarqué du checkout (workstation/src/services/install/embedded-node.ts) : la version
// et les sha256 des quatre cibles sont épinglés dans le dépôt (embedded-node.yml), l'état est
// sondé, la pose télécharge (borne de taille, délai), vérifie le sha256 épinglé, déballe à côté
// puis renomme en ne gardant que bin/node et LICENSE.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeContext, type FakeContext } from "../../tests/lib/fake-context.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
import { EMBEDDED_NODE_VERSION, MAX_DOWNLOAD_BYTES, embeddedNodeBin, embeddedNodeState, ensureEmbeddedNode, readEmbeddedNodePin, type EmbeddedNodePin } from "../src/services/install/embedded-node.ts";

const ENV = ["FORGE_REPO_DIR"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-embedded-node-"));
  process.env.FORGE_REPO_DIR = tmp;
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const target = `${process.platform}-${process.arch === "arm64" ? "arm64" : "x64"}`;
const tarball = `node-v24.24.0-${target}.tar.gz`;
const dist = `/dist/v24.24.0`;

// L'épinglage vit dans le dépôt : les quatre cibles, en 64 hex, à un plancher au moins égal à
// celui du lanceur (shared/launcher.sh).
test("the pin file in the repo holds the version and the sha256 of the four targets, at the launcher's floor", () => {
  const pin = readEmbeddedNodePin();
  assert.match(pin.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(Object.keys(pin.sha256).sort(), ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"]);
  for (const sum of Object.values(pin.sha256)) assert.match(sum, /^[0-9a-f]{64}$/);
  assert.equal(EMBEDDED_NODE_VERSION, pin.version);
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const launcher = readFileSync(join(repo, "shared", "launcher.sh"), "utf8");
  const floor = Number(/"\$major" -ge (\d+)/.exec(launcher)?.[1]);
  assert.ok(floor > 0, "no floor found in shared/launcher.sh");
  assert.ok(Number(pin.version.split(".")[0]) >= floor, `pinned ${pin.version} is below the launcher's floor ${floor}`);
});

test("embeddedNodeState: missing without node/bin/node, present only at the pinned version, old otherwise", async () => {
  assert.deepEqual(await embeddedNodeState(fakeContext({})), { state: "missing", found: null });
  const bin = embeddedNodeBin();
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, "#!/bin/sh\necho v24.24.0\n");
  chmodSync(bin, 0o755);
  assert.deepEqual(await embeddedNodeState(fakeContext({ rules: [{ match: "-v", stdout: "v24.24.0\n" }] })),
    { state: "present", found: "v24.24.0" });
  // 24+ mais pas la version épinglée : un correctif de sécurité se pose aussi sur un poste installé.
  assert.deepEqual(await embeddedNodeState(fakeContext({ rules: [{ match: "-v", stdout: "v24.25.0\n" }] })),
    { state: "old", found: "v24.25.0" });
  assert.deepEqual(await embeddedNodeState(fakeContext({ rules: [{ match: "-v", stdout: "v18.19.1\n" }] })),
    { state: "old", found: "v18.19.1" });
  // Un binaire qui ne tourne pas : old, found null.
  assert.deepEqual(await embeddedNodeState(fakeContext({ rules: [{ match: "-v", code: 1, stderr: "segfault" }] })),
    { state: "old", found: null });
});

// fetch bouchonné : ne sert que les URLs données, 404 sinon ; note l'init (le délai).
function stubFetch(files: Record<string, Buffer>) {
  const real = globalThis.fetch;
  const asked: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    asked.push({ url: u, init });
    const body = files[u.replace(/^https:\/\/nodejs\.org/, "")];
    return body === undefined ? new Response("no", { status: 404 }) : new Response(body);
  }) as typeof fetch;
  return { asked, restore: () => { globalThis.fetch = real; } };
}

// Une vraie archive tar.gz : bin/node (un script qui dit sa version), bin/npm, LICENSE, include/.
function makeTarball(): { archive: Buffer; sha: string } {
  const dir = mkdtempSync(join(tmpdir(), "forge-node-tar-"));
  try {
    const root = join(dir, `node-v24.24.0-${target}`);
    mkdirSync(join(root, "bin"), { recursive: true });
    writeFileSync(join(root, "bin", "node"), "#!/bin/sh\necho v24.24.0\n");
    writeFileSync(join(root, "bin", "npm"), "npm\n");
    writeFileSync(join(root, "LICENSE"), "license\n");
    mkdirSync(join(root, "include"));
    writeFileSync(join(root, "include", "node.h"), "");
    const file = join(dir, "a.tar.gz");
    execFileSync("tar", ["-czf", file, "-C", dir, `node-v24.24.0-${target}`]);
    const archive = readFileSync(file);
    return { archive, sha: createHash("sha256").update(archive).digest("hex") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Un contexte dont le tar est le vrai : le déballage se teste pour de vrai.
function realTarContext(): FakeContext {
  const ctx = fakeContext({});
  const fakeExec = ctx.exec;
  ctx.exec = async (argv, opts) => {
    if (argv[0] === "tar") {
      ctx.calls.push(argv);
      execFileSync("tar", argv.slice(1));
      return { code: 0, stdout: "", stderr: "" };
    }
    return fakeExec(argv, opts);
  };
  return ctx;
}

test("ensureEmbeddedNode downloads with a timeout, checks the pinned sha256, unpacks beside then renames, keeping only bin/node and LICENSE", async () => {
  const { archive, sha } = makeTarball();
  const pin: EmbeddedNodePin = { version: "24.24.0", sha256: { [target]: sha } };
  const fetch = stubFetch({ [`${dist}/${tarball}`]: archive });
  try {
    const ctx = realTarContext();
    assert.equal(await ensureEmbeddedNode(ctx, pin), "v24.24.0");
    // Une seule URL demandée : l'archive, pas un SHASUMS256.txt téléchargé.
    assert.deepEqual(fetch.asked.map((a) => a.url), [`https://nodejs.org${dist}/${tarball}`]);
    // Le téléchargement a un délai.
    assert.ok(fetch.asked[0].init?.signal instanceof AbortSignal);
    // Le déballage va dans un répertoire à côté de node/, pas dans node/ même.
    const tar = ctx.calls.find((c) => c[0] === "tar")!;
    const dest = tar[tar.indexOf("-C") + 1];
    assert.ok(dest.startsWith(join(tmp, ".node-unpack-")), dest);
    assert.notEqual(dest, join(tmp, "node"));
    // node/ ne contient que bin/node et LICENSE : pas npm, npx ni les en-têtes.
    assert.ok(existsSync(join(tmp, "node", "bin", "node")));
    assert.ok(existsSync(join(tmp, "node", "LICENSE")));
    assert.ok(!existsSync(join(tmp, "node", "bin", "npm")));
    assert.ok(!existsSync(join(tmp, "node", "include")));
    // Le binaire posé tourne et dit sa version.
    assert.equal(execFileSync(join(tmp, "node", "bin", "node"), ["-v"]).toString().trim(), "v24.24.0");
    // Plus de répertoire de déballage.
    assert.deepEqual(readdirSync(tmp).filter((f) => f.startsWith(".node-")), []);
  } finally {
    fetch.restore();
  }
});

test("a pose replaces an existing node/ whole: the stale files are gone, and leftover unpack folders too", async () => {
  // Un node/ déjà là, à moitié posé : la pose le remplace, pas de mélange.
  mkdirSync(join(tmp, "node", "bin"), { recursive: true });
  writeFileSync(join(tmp, "node", "bin", "node"), "broken");
  writeFileSync(join(tmp, "node", "stale"), "stale");
  // Un dossier de déballage d'une pose interrompue : la pose le retire.
  mkdirSync(join(tmp, ".node-old-999"));
  writeFileSync(join(tmp, ".node-old-999", "junk"), "");
  const { archive, sha } = makeTarball();
  const pin: EmbeddedNodePin = { version: "24.24.0", sha256: { [target]: sha } };
  const fetch = stubFetch({ [`${dist}/${tarball}`]: archive });
  try {
    assert.equal(await ensureEmbeddedNode(realTarContext(), pin), "v24.24.0");
    assert.equal(readFileSync(join(tmp, "node", "bin", "node"), "utf8"), "#!/bin/sh\necho v24.24.0\n");
    assert.ok(!existsSync(join(tmp, "node", "stale")));
    assert.deepEqual(readdirSync(join(tmp, "node")).sort(), ["LICENSE", "bin"]);
    assert.ok(!existsSync(join(tmp, ".node-old-999")));
  } finally {
    fetch.restore();
  }
});

test("ensureEmbeddedNode refuses an archive whose sha256 is not the pinned one, and poses nothing", async () => {
  const pin: EmbeddedNodePin = { version: "24.24.0", sha256: { [target]: "0".repeat(64) } };
  const fetch = stubFetch({ [`${dist}/${tarball}`]: Buffer.from("tampered") });
  try {
    await assert.rejects(ensureEmbeddedNode(fakeContext({}), pin), (e: unknown) => {
      assert.ok(e instanceof ForgeError);
      assert.match(e.message, /sha256 mismatch/);
      return true;
    });
    assert.ok(!existsSync(join(tmp, "node")));
  } finally {
    fetch.restore();
  }
});

test("ensureEmbeddedNode refuses a target without a pinned sha256, before any download", async () => {
  const pin: EmbeddedNodePin = { version: "24.24.0", sha256: {} };
  const fetch = stubFetch({});
  try {
    await assert.rejects(ensureEmbeddedNode(fakeContext({}), pin), /no sha256 pinned/);
    assert.deepEqual(fetch.asked, []);
  } finally {
    fetch.restore();
  }
});

test("ensureEmbeddedNode refuses a failed download", async () => {
  const pin: EmbeddedNodePin = { version: "24.24.0", sha256: { [target]: "0".repeat(64) } };
  const fetch = stubFetch({}); // 404
  try {
    await assert.rejects(ensureEmbeddedNode(fakeContext({}), pin), /HTTP 404/);
  } finally {
    fetch.restore();
  }
});

test("ensureEmbeddedNode says what to do when the network fails (offline or timeout)", async () => {
  const pin: EmbeddedNodePin = { version: "24.24.0", sha256: { [target]: "0".repeat(64) } };
  const real = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
  try {
    await assert.rejects(ensureEmbeddedNode(fakeContext({}), pin), (e: unknown) => {
      assert.ok(e instanceof ForgeError);
      assert.match(e.message, /offline, or slower than/);
      assert.match(e.message, /forge init again/);
      return true;
    });
    assert.ok(!existsSync(join(tmp, "node")));
  } finally {
    globalThis.fetch = real;
  }
});

test("ensureEmbeddedNode refuses a download that announces more than the limit", async () => {
  const pin: EmbeddedNodePin = { version: "24.24.0", sha256: { [target]: "0".repeat(64) } };
  const real = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ "content-length": String(MAX_DOWNLOAD_BYTES + 1) }),
    body: null,
  })) as unknown as typeof fetch;
  try {
    await assert.rejects(ensureEmbeddedNode(fakeContext({}), pin), /over the limit/);
  } finally {
    globalThis.fetch = real;
  }
});

test("ensureEmbeddedNode stops a download that grows past the limit", async () => {
  const pin: EmbeddedNodePin = { version: "24.24.0", sha256: { [target]: "0".repeat(64) } };
  const chunk = new Uint8Array(1024 * 1024);
  let sent = 0;
  // 200 MiB en un seul tampon réutilisé : le corps dépasse la borne sans charger 200 MiB.
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent++ * chunk.byteLength <= MAX_DOWNLOAD_BYTES) c.enqueue(chunk);
      else c.close();
    },
  });
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(body)) as typeof fetch;
  try {
    await assert.rejects(ensureEmbeddedNode(fakeContext({}), pin), /exceeded the limit/);
  } finally {
    globalThis.fetch = real;
  }
});

test("ensureEmbeddedNode is a no-op when the embedded Node is already at the pinned version, and reposes it at another 24.x", async () => {
  const bin = embeddedNodeBin();
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, "fake");
  const ctx = fakeContext({ rules: [{ match: "-v", stdout: `v${EMBEDDED_NODE_VERSION}\n` }] });
  assert.equal(await ensureEmbeddedNode(ctx), `v${EMBEDDED_NODE_VERSION}`);
  assert.equal(ctx.calls.filter((c) => c[0] === "tar").length, 0);
  // Une autre version 24+ embarquée : pas présente, la pose la remplace.
  const { archive, sha } = makeTarball();
  const pin: EmbeddedNodePin = { version: "24.24.0", sha256: { [target]: sha } };
  const fetch = stubFetch({ [`${dist}/${tarball}`]: archive });
  try {
    const ctx2 = fakeContext({ rules: [{ match: "-v", stdout: "v24.25.0\n" }] });
    const wrapped = realTarContext();
    wrapped.exec = async (argv, opts) => {
      if (argv[0] === "tar") {
        wrapped.calls.push(argv);
        execFileSync("tar", argv.slice(1));
        return { code: 0, stdout: "", stderr: "" };
      }
      return ctx2.exec(argv, opts);
    };
    assert.equal(await ensureEmbeddedNode(wrapped, pin), "v24.24.0");
    assert.ok(wrapped.calls.some((c) => c[0] === "tar"));
  } finally {
    fetch.restore();
  }
});
