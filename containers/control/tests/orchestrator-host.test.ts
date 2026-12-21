import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";
import type { MissionSpec } from "../../../shared/src/container-api/missions.ts";

// Serveur de test : répond à chaque connexion par la ligne scriptée (ou se tait si null).
async function withServer(
  reply: string | null,
  fn: (path: string, received: string[]) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "forge-host-"));
  const path = join(dir, "host.sock");
  const received: string[] = [];
  const sockets: Socket[] = [];
  const server: Server = createServer((s) => {
    sockets.push(s);
    let buf = "";
    s.on("data", (d) => {
      buf += d.toString();
      if (buf.includes("\n")) {
        received.push(buf.split("\n")[0]);
        if (reply !== null) s.write(reply + "\n");
      }
    });
    s.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(path, r));
  try {
    await fn(path, received);
  } finally {
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
}

const mission: MissionSpec = {
  kind: "dev", ticket: "T-1", subtask: "a", repository: "r", branch: "agent/x", base: "main", instruction: "do it",
  files: { spec: "# spec", answers: null, split: null }, briefs: [],
};

test("status renvoie les exécuteurs validés", async () => {
  const reply = JSON.stringify({
    ok: true,
    executors: [
      { name: "agent-executor-1", mission: null, session: "idle" },
      { name: "agent-executor-2", mission: { kind: "dev", ticket: "T-1", subtask: "a", repository: "r", branch: "b", base: "main" }, session: "working" },
      // Un exécuteur en pause (forge team pause), le mot que l'hôte envoie.
      { name: "agent-executor-3", mission: null, session: "paused" },
    ],
  });
  await withServer(reply, async (path, received) => {
    const r = await socketHost(path).status();
    assert.equal(r.length, 3);
    assert.equal(r[1].mission?.branch, "b");
    assert.equal(r[2].session, "paused");
    assert.equal(received[0], '{"op":"status"}');
  });
});

test("assign envoie exactement la ligne attendue", async () => {
  await withServer('{"ok":true}', async (path, received) => {
    await socketHost(path).assign("agent-executor-1", mission);
    assert.equal(received[0], JSON.stringify({ op: "assign", to: "agent-executor-1", mission }));
  });
});

test("release et events", async () => {
  await withServer('{"ok":true}', async (path, received) => {
    await socketHost(path).release("e1");
    assert.equal(received[0], '{"op":"release","to":"e1"}');
  });
  const ev = { id: 3, kind: "done", executor: "e", ticket: "T", subtask: "s", branch: "b", report: null, mission: "dev", qa: null };
  await withServer(JSON.stringify({ ok: true, events: [ev], last: 5 }), async (path, received) => {
    assert.deepEqual(await socketHost(path).events(2), { events: [ev], last: 5 });
    assert.equal(received[0], '{"op":"events","after":2}');
  });
});

test("un refus de l'hôte devient une HostError", async () => {
  await withServer('{"ok":false,"error":"busy"}', async (path) => {
    await assert.rejects(socketHost(path).release("e"), (e) => e instanceof HostError && /busy/.test(e.message));
  });
});

test("une réponse mal formée est refusée", async () => {
  await withServer('{"ok":true,"events":[{"id":"1"}],"last":1}', async (path) => {
    await assert.rejects(socketHost(path).events(0), HostError);
  });
  // `last` absent, négatif ou non entier ; des évènements hors d'ordre ou au-delà de `last`.
  const ev = (id: number) => ({ id, kind: "done", executor: "e", ticket: "T", subtask: "s", branch: "b", report: null, mission: "dev", qa: null });
  for (const bad of [
    { ok: true, events: [] },
    { ok: true, events: [], last: -1 },
    { ok: true, events: [], last: 1.5 },
    { ok: true, events: [ev(2), ev(1)], last: 2 },
    { ok: true, events: [ev(3)], last: 2 },
    { ok: true, events: [], last: 0, extra: 1 },
  ]) {
    await withServer(JSON.stringify(bad), async (path) => {
      await assert.rejects(socketHost(path).events(0), (e) => e instanceof HostError && /events/.test(e.message));
    });
  }
  await withServer('{"ok":true,"executors":[{"name":"a","mission":null,"session":"idle","extra":1}]}', async (path) => {
    await assert.rejects(socketHost(path).status(), HostError);
  });
  await withServer('{"ok":true,"executors":[{"name":"a","mission":null,"session":"nope"}]}', async (path) => {
    await assert.rejects(socketHost(path).status(), HostError);
  });
  await withServer("pas du json", async (path) => {
    await assert.rejects(socketHost(path).status(), /status/);
  });
});

test("un hôte muet déclenche le délai", async () => {
  await withServer(null, async (path) => {
    await assert.rejects(socketHost(path, { timeoutMs: 200 }).status(), (e) => e instanceof HostError && /status/.test(e.message));
  });
});

test("assign a son propre délai, séparé de celui des autres ops", async () => {
  await withServer(null, async (path) => {
    const host = socketHost(path, { timeoutMs: 100, assignTimeoutMs: 400 });
    const t0 = Date.now();
    await assert.rejects(host.assign("e", mission), (e) => e instanceof HostError && /assign : délai de 400 ms/.test(e.message));
    assert.ok(Date.now() - t0 >= 350);
    await assert.rejects(host.status(), /status : délai de 100 ms/);
  });
});

test("un socket absent est une HostError", async () => {
  await assert.rejects(socketHost("/nonexistent/forge.sock").status(), HostError);
});

test("events lit un ask avec sa réponse recommandée ; un ask sans recommended est refusé", async () => {
  const ask = { id: 4, kind: "ask", executor: "e", ticket: "T-1", subtask: "T-1.1", text: "Which limit?", recommended: null, mission: "qa" };
  await withServer(JSON.stringify({ ok: true, events: [ask], last: 4 }), async (path) => {
    assert.deepEqual(await socketHost(path).events(0), { events: [ask], last: 4 });
  });
  const { recommended: _r, ...bare } = ask;
  await withServer(JSON.stringify({ ok: true, events: [bare], last: 4 }), async (path) => {
    await assert.rejects(socketHost(path).events(0), HostError);
  });
});

test("events lit le done d'une QA avec son compte rendu ; un défaut mal typé ou un done sans mission est refusé", async () => {
  const qa = {
    id: 5, kind: "done", executor: "e", ticket: "T-1", subtask: "T-1.2", branch: "agent/T-1.2", report: "ran it", mission: "qa",
    qa: { verdict: "ko", defects: [{ subtask: "T-1.1", text: "the list is empty" }, { subtask: null, text: "slow" }] },
  };
  await withServer(JSON.stringify({ ok: true, events: [qa], last: 5 }), async (path) => {
    // A done journaled before `ran` and `prs`: read with empty lists, never an invalid event.
    assert.deepEqual(await socketHost(path).events(0), { events: [{ ...qa, qa: { ...qa.qa, ran: [], prs: [] } }], last: 5 });
  });
  const ran = { ...qa, qa: { verdict: "ok", defects: [], ran: ["npm start, then the page"], prs: [{ subtask: "T-1.1", title: "feat: x", body: "b" }] } };
  await withServer(JSON.stringify({ ok: true, events: [ran], last: 5 }), async (path) => {
    assert.deepEqual(await socketHost(path).events(0), { events: [ran], last: 5 });
  });
  // T-113 (règle 2) : `observations` fait l'aller-retour ; un done journalisé avec `followUp` (d'avant) se lit encore, la proposition laissée de côté.
  const obs = { kind: "vulnerability", title: "Old check", files: ["a.ts"], text: "It predates the ticket.", urgent: true };
  const withObs = { ...ran, qa: { ...ran.qa, observations: [obs] } };
  await withServer(JSON.stringify({ ok: true, events: [withObs], last: 5 }), async (path) => {
    assert.deepEqual(await socketHost(path).events(0), { events: [withObs], last: 5 });
  });
  const old = { ...ran, qa: { ...ran.qa, followUp: { title: "t", priority: null, why: "w", points: [], addTo: null } } };
  await withServer(JSON.stringify({ ok: true, events: [old], last: 5 }), async (path) => {
    assert.deepEqual(await socketHost(path).events(0), { events: [ran], last: 5 });
  });
  for (const bad of [{ ...obs, kind: "minor" }, { ...obs, urgent: "yes" }, { ...obs, extra: 1 }]) {
    await withServer(JSON.stringify({ ok: true, events: [{ ...ran, qa: { ...ran.qa, observations: [bad] } }], last: 5 }), async (path) => {
      await assert.rejects(socketHost(path).events(0), HostError);
    });
  }
  const badDefect = { ...qa, qa: { verdict: "ko", defects: [{ subtask: 3, text: "x" }] } };
  const { mission: _m, ...noMission } = qa;
  for (const bad of [badDefect, { ...noMission, qa: null }]) {
    await withServer(JSON.stringify({ ok: true, events: [bad], last: 5 }), async (path) => {
      await assert.rejects(socketHost(path).events(0), HostError);
    });
  }
});

test("replace envoie la ligne du contrat et rend l'une des trois issues ; une forme inconnue est refusée", async () => {
  const b = { repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1" };
  const replaced = { kind: "replaced", onto: "a".repeat(40), oldTip: "b".repeat(40), tip: "c".repeat(40), commits: 2 };
  for (const out of [replaced, { kind: "current", onto: "a".repeat(40) }, { kind: "needs-agent", reason: "conflict", detail: "x" }]) {
    await withServer(JSON.stringify({ ok: true, ...out }), async (path, received) => {
      assert.deepEqual(await socketHost(path).replace(b), out);
      assert.equal(received[0], JSON.stringify({ op: "replace", ...b }));
    });
  }
  for (const bad of [{ kind: "replaced", onto: "a" }, { kind: "other" }, { kind: "current", onto: "a", extra: 1 }]) {
    await withServer(JSON.stringify({ ok: true, ...bad }), async (path) => {
      await assert.rejects(socketHost(path).replace(b), (e) => e instanceof HostError && /replace/.test(e.message));
    });
  }
});

test("stack envoie la ligne du contrat et rend un état par branche ; un état de moins est refusé", async () => {
  const branches = [
    { repository: "web", branch: "agent/T-1.1", base: "origin/main" },
    { repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1" },
  ];
  const states = [
    { branch: "agent/T-1.1", current: true, builtOn: "a".repeat(40), behind: true },
    { branch: "agent/T-1.2", current: false, builtOn: null, behind: false },
  ];
  await withServer(JSON.stringify({ ok: true, branches: states }), async (path, received) => {
    assert.deepEqual(await socketHost(path).stack(branches), states);
    assert.equal(received[0], JSON.stringify({ op: "stack", branches }));
  });
  await withServer(JSON.stringify({ ok: true, branches: [states[0]] }), async (path) => {
    await assert.rejects(socketHost(path).stack(branches), (e) => e instanceof HostError && /stack/.test(e.message));
  });
});

test("un examen (mission recheck) tenu par un exécuteur se lit dans status, et son done dans events ; un qa non nul sur un examen est refusé", async () => {
  const held = { kind: "recheck", ticket: "T-1", subtask: "T-1.1", repository: "r", branch: "agent/T-1.1", base: "main" };
  await withServer(JSON.stringify({ ok: true, executors: [{ name: "e", mission: held, session: "working" }] }), async (path) => {
    const r = await socketHost(path).status();
    assert.equal(r[0].mission?.kind, "recheck");
  });
  const done = { id: 6, kind: "done", executor: "e", ticket: "T-1", subtask: "T-1.1", branch: "agent/T-1.1", report: "verdict: current", mission: "recheck", qa: null };
  await withServer(JSON.stringify({ ok: true, events: [done], last: 6 }), async (path) => {
    assert.deepEqual(await socketHost(path).events(0), { events: [done], last: 6 });
  });
  const withQa = { ...done, qa: { verdict: "ok", defects: [], ran: [], prs: [] } };
  await withServer(JSON.stringify({ ok: true, events: [withQa], last: 6 }), async (path) => {
    await assert.rejects(socketHost(path).events(0), HostError);
  });
});
