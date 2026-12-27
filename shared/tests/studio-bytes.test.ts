import assert from "node:assert/strict";
import { test } from "node:test";
import { studioBytes, StudioError } from "../src/studio-http.ts";

const url = new URL("https://studio.example/api/v1/files/a");
const get = (response: () => Response, size: number) => studioBytes(url, "token", async () => response(), size);
const refusal = (kind: string, status = 0) => (e: unknown) => e instanceof StudioError && e.kind === kind && e.status === status;

test("a file over 1 MiB is read whole, as bytes", async () => {
  const bytes = Buffer.alloc(3 * 1024 * 1024, 0xff);
  assert.ok((await get(() => new Response(bytes), bytes.length)).equals(bytes));
});

test("the reading stops at the first byte over the size, whatever the answer announces", async () => {
  let sent = 0;
  // Un corps sans fin : seule la borne l'arrête.
  const endless = () => new Response(new ReadableStream({
    pull: (c) => { sent += 1024; c.enqueue(new Uint8Array(1024)); },
  }), { headers: { "content-length": "10" } });
  await assert.rejects(get(endless, 4096), refusal("oversize"));
  assert.ok(sent < 64 * 1024, `${sent} bytes were read`);
});

test("a redirection is refused, never followed with the token", async () => {
  await assert.rejects(get(() => new Response(null, { status: 302, headers: { location: "https://other.example/" } }), 10), refusal("other", 302));
});
