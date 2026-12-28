// `brief.read` d'un fichier rend `image` pour un PNG ou un JPEG de 1 Mio au plus et de 4096 px au plus (T-197, capacité `briefs.images`) :
// règle 1 (la signature se lit dans le contenu, un lien n'est pas suivi, les bornes tiennent) et règle 2 (le champ et la capacité).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { briefReadResult } from "../../shared/src/workstation-api/results.ts";
import { CAPTURE_BYTES_MAX } from "../../shared/src/container-api/qa-captures.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { home, inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

const store = () => join(home, ".local", "share", "agent-forge", "briefs");
const png = (w: number, h: number, pad = 0): Buffer => {
  const b = Buffer.alloc(33 + pad);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
const read = async (path: string) => {
  const p = project(inControl());
  const cfg = loadConfig(configPath()).project!;
  return await HANDLERS["brief.read"]!(p.ctx, cfg, { path } as never, null, Date.now() + 30_000) as Record<string, unknown>;
};
const put = (name: string, data: Buffer | string) => {
  mkdirSync(join(store(), "shop"), { recursive: true });
  writeFileSync(join(store(), "shop", name), data);
};

test("the capability briefs.images is declared", async () => {
  assert.ok((await declaredCapabilities()).includes("briefs.images"));
});

test("a valid PNG comes back with its format, size and base64 content", async () => {
  const b = png(640, 480);
  put("a.png", b);
  const r = await read("shop/a.png");
  assert.deepEqual(r.image, { format: "png", width: 640, height: 480, data: b.toString("base64") });
  assert.equal(r.text, null);
  assert.equal(briefReadResult.safeParse(r).success, true);
});

test("a wrong signature under an image extension gets no image", async () => {
  put("b.png", Buffer.concat([Buffer.from("not an image"), Buffer.alloc(40)]));
  assert.equal("image" in (await read("shop/b.png")), false);
});

test("a PNG over 1 MiB or over 4096 px a side gets no image", async () => {
  put("heavy.png", png(10, 10, CAPTURE_BYTES_MAX));
  put("wide.png", png(4097, 10));
  assert.equal("image" in (await read("shop/heavy.png")), false);
  assert.equal("image" in (await read("shop/wide.png")), false);
});

test("a link is not followed and a text file has no image", async () => {
  mkdirSync(join(store(), "shop"), { recursive: true });
  const target = join(home, "outside.png");
  writeFileSync(target, png(5, 5));
  symlinkSync(target, join(store(), "shop", "l.png"));
  put("t.md", "hello");
  await assert.rejects(read("shop/l.png"));
  const r = await read("shop/t.md");
  assert.equal("image" in r, false);
  assert.equal(r.text, "hello");
});

test("the answer of a host without the field is read by the workstation", () => {
  assert.equal(briefReadResult.safeParse({ path: "shop/a.png", bytes: 33, text: null }).success, true);
});
