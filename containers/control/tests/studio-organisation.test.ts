// Le garde de l'organisation du jeton (organisation.ts) : un jeton d'une autre
// organisation que celle de la config n'envoie rien au Studio, ni un jeton dont
// /me ne donne aucune organisation quand la config en nomme une.
import assert from "node:assert/strict";
import { test } from "node:test";
import { organisationGuard } from "../src/studio/organisation.ts";
import { StudioError, studioRequest } from "../../../shared/src/studio-http.ts";
import type { StudioSettings } from "../../../shared/src/ticket/studio-source.ts";

const SETTINGS: StudioSettings = { origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "demo", credential: "/t" };

function studio(me: Record<string, unknown>) {
  const seen: string[] = [];
  const send = (async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    seen.push(path);
    return new Response(JSON.stringify(path === "/api/v1/me" ? me : { items: [], nextCursor: null }), { status: 200 });
  }) as typeof fetch;
  return { send, seen };
}
const ME = (slug: string) => ({ user: { name: "Alice" }, token: { scope: "write" }, organisation: { id: "o", slug, name: "Org" } });
const items = (send: typeof fetch, token = "tok") => studioRequest(new URL("/api/v1/items", SETTINGS.origin), token, send);

test("a token of another organisation is refused before any request of a bridge, and says how to reconnect", async () => {
  const { send, seen } = studio(ME("autre"));
  const guarded = organisationGuard({ ...SETTINGS, organisation: "acme" }, send);
  await assert.rejects(items(guarded), (e: Error) => e instanceof StudioError && /autre/.test(e.message) && /forge connect studio/.test(e.message));
  // The verdict is kept for this token: /me is not read again, and nothing else left.
  await assert.rejects(items(guarded), StudioError);
  assert.deepEqual(seen, ["/api/v1/me"]);
});

test("a token of the configured organisation goes through, /me read once per token", async () => {
  const { send, seen } = studio(ME("acme"));
  const guarded = organisationGuard({ ...SETTINGS, organisation: "acme" }, send);
  await items(guarded);
  await items(guarded);
  await items(guarded, "other-token");
  assert.deepEqual(seen, ["/api/v1/me", "/api/v1/items", "/api/v1/items", "/api/v1/me", "/api/v1/items"]);
});

test("an organisation in the settings stays required: a /me that names none is refused, nothing else sent", async () => {
  const { send, seen } = studio({ user: { name: "Alice" }, token: { scope: "write" } });
  await assert.rejects(items(organisationGuard({ ...SETTINGS, organisation: "acme" }, send)),
    (e: Error) => e instanceof StudioError && /no organisation/.test(e.message));
  assert.deepEqual(seen, ["/api/v1/me"]);
});

test("without an organisation in the settings, nothing is checked", async () => {
  const { send, seen } = studio(ME("autre"));
  assert.equal(organisationGuard(SETTINGS, send), send);
  await items(send);
  assert.deepEqual(seen, ["/api/v1/items"]);
});
