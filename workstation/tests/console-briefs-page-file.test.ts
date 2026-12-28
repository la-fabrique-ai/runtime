// T-197, one file of a deposited brief (`briefs.pageFile`): rule 1 (the text leaves cleaned and whole; a file that is not an image is never given as one; an image the host sends is checked again here and kept
// under a name of its own content, never the brief's file name; a name outside the entry is refused) and rule 2 (the `image` field present, absent, malformed).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BRIEF_IMAGE_BOUNDS, BriefImageCache, checkImage } from "../src/services/briefs/image-cache.ts";
import { runtime } from "./console-fixture.ts";

const DIRTY = /[\u202e\u200b\u001b]/;
const HELLO = { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities: ["briefs.protocol", "briefs.images"] };

/** A PNG header of the given size (signature + IHDR), padded to `size` bytes: all the engine reads of an image. */
function png(width: number, height: number, size = 64, tag = 0): Buffer {
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head);
  head.writeUInt32BE(13, 8); head.write("IHDR", 12, "latin1"); head.writeUInt32BE(width, 16); head.writeUInt32BE(height, 20); head[24] = 8; head[25] = 6;
  const body = Buffer.alloc(Math.max(0, size - head.length), tag);
  return Buffer.concat([head, body]);
}
const image = (bytes: Buffer, over: object = {}) => ({ format: "png", width: 10, height: 20, data: bytes.toString("base64"), ...over });

/** The engine's action with the Herdr App's folder set (`image()` of the screen resolves under it). */
function action(r: ReturnType<typeof runtime>, name: string, payload: object, appHome: string) {
  return new Promise<any>((resolve, reject) => {
    const child = execFile(process.execPath, [join(import.meta.dirname, "../console/engine/cli.ts"), name],
      { cwd: r.path(), env: { FORGE_CONSOLE_HOME: r.path(), XDG_CONFIG_HOME: r.path("config"), FORGE_HOME: r.path(), HERDR_APP_HOME: appHome, PATH: r.path("bin") + ":/usr/bin:/bin" } }, (error, stdout) => {
        try { resolve(JSON.parse(stdout)); } catch (cause) { reject(error ?? cause); }
      });
    child.stdin!.end(JSON.stringify(payload));
  });
}

function host(t: Parameters<typeof runtime>[0], answer: object, path = "d/pic.png") {
  const r = runtime(t);
  r.put("hello", HELLO);
  r.put("brief.read", { path: `notes/${path}`, ...answer });
  const app = r.path("app");
  mkdirSync(app, { recursive: true });
  return { r, app };
}
const cached = (app: string) => { try { return readdirSync(join(app, "briefs", "forge-dev")); } catch { return []; } };

test("a text file leaves cleaned and whole: nothing is cut, however long", async (t) => {
  const long = `# \u202eTi\u200btle\u001b[2J\n${"line of the brief\n".repeat(30_000)}last line`;
  const { r, app } = host(t, { bytes: long.length, text: long }, "d/brief.md");
  const { data } = await action(r, "briefs.pageFile", { set: "notes", entry: "d", path: "d/brief.md" }, app);
  assert.equal(data.kind, "text");
  assert.equal(DIRTY.test(data.text), false);
  assert.ok(data.text.endsWith("last line") && data.text.length > 400_000);
  assert.equal(r.calls().filter((c) => c.verb === "brief.read").length, 1);
});

test("a path outside the entry, up a folder, or under .forge is refused before the host is asked", async (t) => {
  const { r, app } = host(t, { bytes: 3, text: "abc" }, "d/x.md");
  const paths = ["other/x.md", "../x.md", "d/../x.md", ".forge/options/notes.json", "dd/x.md"];
  const replies = await Promise.all(paths.map((path) => action(r, "briefs.pageFile", { set: "notes", entry: "d", path }, app)));
  assert.deepEqual(replies.map((x) => x.error !== undefined), paths.map(() => true));
  assert.equal(r.calls().some((c) => c.verb === "brief.read"), false);
});

test("not a text and not an image: the name and the weight, and why; over 1 MiB says it is too big", async (t) => {
  const small = host(t, { bytes: 5, text: null }, "d/data.bin");
  const a = (await action(small.r, "briefs.pageFile", { set: "notes", entry: "d", path: "d/data.bin" }, small.app)).data;
  assert.deepEqual([a.kind, a.why, a.bytes, a.shown], ["other", "not-text", 5, "d/data.bin"]);
  const big = host(t, { bytes: 3_000_000, text: null }, "d/big.md");
  assert.equal((await action(big.r, "briefs.pageFile", { set: "notes", entry: "d", path: "d/big.md" }, big.app)).data.why, "too-big");
});

test("an image the host sends, and the engine checks again, is kept under a name of its own content and given as a path under the app's folder", async (t) => {
  const bytes = png(10, 20);
  const { r, app } = host(t, { bytes: bytes.length, text: null, image: image(bytes) });
  const { data } = await action(r, "briefs.pageFile", { set: "notes", entry: "d", path: "d/pic.png" }, app);
  assert.deepEqual([data.kind, data.format, data.width, data.height], ["image", "png", 10, 20]);
  const [name] = cached(app);
  assert.match(name!, /^[0-9a-f]{32}\.png$/);
  assert.equal(data.image, `briefs/forge-dev/${name}`);
  assert.deepEqual(readFileSync(join(app, data.image)), bytes);
  // The file of the brief is « pic.png »: its name is nowhere in the cache's.
  assert.equal(cached(app).some((n) => n.includes("pic")), false);
});

test("an image the engine refuses is a file of another kind, even when the host sent it, and nothing is kept", async (t) => {
  const real = png(10, 20, 64);
  const refused: [string, object, number][] = [
    ["a wrong signature under an image name", image(Buffer.from("this is text, not an image at all, but it is long enough")), 55],
    ["too heavy (over 1 MiB)", image(png(10, 20, 1_048_577)), 1_048_577],
    ["too wide (header says 5000 px)", image(png(5000, 20), { width: 5000 }), 64],
    ["a weight that is not the announced one", image(real), 99],
    ["dimensions that are not the announced ones", image(real, { width: 11 }), 64],
    ["a format that is not the content's", image(real, { format: "jpeg" }), 64],
    ["data that is not base64", { format: "png", width: 10, height: 20, data: "!!not base64!!" }, 64],
  ];
  // A field of another shape does not pass the protocol's own schema: the read is refused as an answer the host should not give, and nothing is kept.
  const malformed: [string, unknown][] = [["a field of another shape", "an image"], ["a field with the wrong types", { format: 1, width: "10", height: null, data: 3 }]];
  const results = await Promise.all(refused.map(async ([, field, bytes]) => {
    const { r, app } = host(t, { bytes, text: null, image: field });
    return { reply: await action(r, "briefs.pageFile", { set: "notes", entry: "d", path: "d/pic.png" }, app), kept: cached(app) };
  }));
  results.forEach(({ reply, kept }, i) => {
    assert.deepEqual([reply.data?.kind, reply.data?.why, kept], ["other", "image-refused", []], refused[i]![0]);
  });
  for (const [name, field] of malformed) {
    const { r, app } = host(t, { bytes: 64, text: null, image: field });
    const reply = await action(r, "briefs.pageFile", { set: "notes", entry: "d", path: "d/pic.png" }, app);
    assert.deepEqual([reply.data, typeof reply.error?.message, cached(app)], [undefined, "string", []], name);
  }
});

test("the host that gives no image field (an older host) gives a file of another kind; the field is never guessed from the name", async (t) => {
  const { r, app } = host(t, { bytes: 70, text: null });
  const { data } = await action(r, "briefs.pageFile", { set: "notes", entry: "d", path: "d/pic.png" }, app);
  assert.deepEqual([data.kind, data.why], ["other", "not-text"]);
  assert.deepEqual(cached(app), []);
  // A file with an image name whose content is text is shown as text: its extension decides nothing.
  const text = host(t, { bytes: 4, text: "just" });
  assert.equal((await action(text.r, "briefs.pageFile", { set: "notes", entry: "d", path: "d/pic.png" }, text.app)).data.kind, "text");
});

test("without the app's folder the file is kept and no path is given", async (t) => {
  const bytes = png(10, 20);
  const { r } = host(t, { bytes: bytes.length, text: null, image: image(bytes) });
  const { data } = await r.action("briefs.pageFile", { set: "notes", entry: "d", path: "d/pic.png" });
  assert.deepEqual([data.kind, data.image], ["image", null]);
});

test("the checks of an image, one by one, and the bounds of the cache: at most 48 files and 32 MiB, the oldest first", (t) => {
  const real = png(10, 20);
  assert.ok(checkImage(image(real), real.length));
  assert.equal(checkImage(image(real), real.length + 1), null);
  assert.equal(checkImage(undefined, 1), null);
  const root = join(runtimeFolder(t), "cache");
  const cache = new BriefImageCache(root);
  for (let n = 1; n <= BRIEF_IMAGE_BOUNDS.files + 5; n++) assert.ok(cache.put(checkImage(image(png(10, 20, 64, n)), 64)!), String(n));
  assert.equal(readdirSync(root).length, BRIEF_IMAGE_BOUNDS.files);
  // The same image again is the same file, not a new one.
  const first = cache.put(checkImage(image(png(10, 20, 64, 100)), 64)!);
  assert.equal(cache.put(checkImage(image(png(10, 20, 64, 100)), 64)!), first);
  assert.equal(existsSync(first!), true);
  // Heavy images push the oldest out by weight.
  for (let n = 0; n < 40; n++) cache.put(checkImage(image(png(10, 20, 1_000_000, 200 + n)), 1_000_000)!);
  const total = readdirSync(root).reduce((sum, name) => sum + readFileSync(join(root, name)).length, 0);
  assert.ok(total <= BRIEF_IMAGE_BOUNDS.bytes, String(total));
});

function runtimeFolder(t: Parameters<typeof runtime>[0]): string { return runtime(t).path(); }
