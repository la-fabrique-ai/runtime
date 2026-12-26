// The search through the real engine over a stand-in host (T-178.2): `issues.search` is answered from the host's own list (`tickets.list`, every status) and adds no verb
// to the host's protocol. (A one-shot action is a process of its own, so the list kept between two searches of a live engine is not seen here.)
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const line = (id: string, title: string, status = "dev", more: object = {}) => ({ id, title, status, priority: 0, waiting: 0, held: false, lastQa: null, prs: [], problems: [],
  subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 }, ...more });
const WORDS = ["facture", "commande", "client", "rapport", "import", "tableau", "panier", "paiement", "livraison", "avoir", "stock", "compte"];
const many = Array.from({ length: 400 }, (_, i) => line(`T-${i + 100}`, `${WORDS[i % 12]} ${WORDS[(i * 7) % 12]} numéro ${i}`, i % 3 === 0 ? "done" : "dev"));

test("a search is answered from the host's list of every status, with the engine's own wiring, and no verb of the search's own is asked", async (t) => {
  const r = runtime(t);
  r.put("tickets", { problems: [], tickets: [line("T-38", "Export CSV des commandes"), line("T-39", "Autre sujet", "done"), ...many] });
  const { data } = await r.action("issues.search", { text: "exprot csv" });
  assert.equal(data.hits[0].key, "T-38");
  assert.equal(data.total, 402);
  assert.deepEqual([...new Set(r.calls().map((c) => c.verb))].filter((v) => v !== "hello").sort(), ["status", "tickets.list"]);
});

test("the text is bounded and nothing but data crosses", async (t) => {
  const r = runtime(t);
  r.put("tickets", { problems: [], tickets: [line("T-38", "Export CSV des commandes")] });
  const { data } = await r.action("issues.search", { text: `csv ${"z".repeat(1000)}` });
  assert.ok(data.text.length <= 80);
});
