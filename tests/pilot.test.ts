import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fakeContext, type ExecRule } from "./lib/fake-context.ts";
import { rpcRefuses } from "./lib/fake-rpc.ts";
import { FakeIncus } from "./lib/fake-incus.ts";
import { randomUUID } from "node:crypto";
import { createContext } from "../cli/lib/context.ts";
import { apiDataDir } from "../cli/lib/paths.ts";
import { ensurePilot, PILOT_INSTRUCTION } from "../cli/lib/pilot.ts";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os, { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdPilot, cmdPilotLaptop, cmdPilotSend } from "../cli/lib/commands/pilot.ts";
import { saveHost } from "../cli/lib/laptop/state.ts";

const previousDataHome = process.env.XDG_DATA_HOME;
let dataHome: string;
const previousForgeHome = process.env.FORGE_HOME;
// The Pilot starts only with its tool's credential on the host: a Claude token here.
const withToken = (home: string) => {
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-pilot\n");
};
beforeEach(() => {
  dataHome = mkdtempSync(join(tmpdir(), "forge-pilot-data-"));
  process.env.XDG_DATA_HOME = dataHome;
  process.env.FORGE_HOME = dataHome;
  withToken(dataHome);
});
afterEach(() => {
  if (previousDataHome === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previousDataHome;
  if (previousForgeHome === undefined) delete process.env.FORGE_HOME;
  else process.env.FORGE_HOME = previousForgeHome;
  rmSync(dataHome, { recursive: true, force: true });
});

const CONTROL = "agent-control";
const state = (s: string): ExecRule => s === "none"
  ? { match: "-- hc get agent", code: 3, stderr: '{"error":{"kind":"not_found"}}' }
  : s === "exited"
    ? { match: "-- hc get agent", stdout: '{"state":"finished","exit_code":0,"status":null}' }
    : { match: "-- hc get agent", stdout: `{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"${s}"}}` };

// `hc get agent` rend `initial`, puis `idle` une fois `hc run` passé.
function setup(rules: ExecRule[]) {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", CONTROL, { status: "Running" });
  const ctx = fakeContext({ incus: fake, rules: [
    ...rules,
    { match: "forge-team ticket ", stdout: '{"preparation":null}' },
    { match: "--input-type=module-typescript", stdout: JSON.stringify("00000000-0000-4000-8000-000000000001") },
  ] });
  const inner = ctx.exec;
  let started = false;
  ctx.exec = async (argv, opts) => {
    const line = argv.join(" ");
    if (line.includes("-- hc run ")) started = true;
    if (started && line.includes("-- hc get agent")) {
      ctx.calls.push(argv);
      return { code: 0, stdout: '{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"idle"}}', stderr: "" };
    }
    return inner(argv, opts);
  };
  return ctx;
}
const runs = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" ")).filter((c) => c.includes("-- hc run "));

test("no agent terminal in the control: ensurePilot starts forge-agent in /workspace, with the Pilot's instruction", async () => {
  const ctx = setup([state("none")]);
  assert.equal(await ensurePilot(ctx), "started");
  const [run] = runs(ctx);
  assert.ok(run.includes(`exec ${CONTROL} `) && run.includes("--name agent --cwd /workspace ") && run.includes("forge-agent"), run);
  // Le Pilote parle à l'humain : il garde le mode auto.
  assert.ok(run.endsWith("--permission-mode auto"), run);
  const write = ctx.calls.map((c) => c.join(" ")).find((c) => c.includes("node -e") && c.endsWith("/home/aiuser/.forge/instruction.md"))!;
  assert.ok(write.includes(`exec ${CONTROL} --user 1001`), write);
  assert.ok(PILOT_INSTRUCTION.startsWith("[forge] You are the Pilot of this project."));
});

test("Review Focus 4: a working session is left alone; fresh starts one anyway", async () => {
  const ctx = setup([state("working")]);
  assert.equal(await ensurePilot(ctx), "running");
  assert.deepEqual(runs(ctx), []);
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("hc kill")));
  const fresh = setup([state("working")]);
  assert.equal(await ensurePilot(fresh, { fresh: true }), "started");
  assert.equal(runs(fresh).length, 1);
});

test("fresh with bypassPermissions starts the Pilot without auto mode's checker; without fresh it is refused", async () => {
  const fresh = setup([state("working")]);
  assert.equal(await ensurePilot(fresh, { fresh: true, bypassPermissions: true }), "started");
  const [run] = runs(fresh);
  assert.ok(run.endsWith("--permission-mode bypassPermissions"), run);
  const ctx = setup([state("working")]);
  await assert.rejects(ensurePilot(ctx, { bypassPermissions: true }), /only goes with --fresh/);
  assert.deepEqual(runs(ctx), []);
});

test("a live session without a readable state (unknown) is left alone: the human's conversation is never cut", async () => {
  const ctx = setup([state("starting")]);
  assert.equal(await ensurePilot(ctx), "running");
  assert.deepEqual(runs(ctx), []);
});

test("Review Focus 2: an exited session is replaced", async () => {
  const ctx = setup([state("exited")]);
  assert.equal(await ensurePilot(ctx), "started");
  assert.equal(runs(ctx).length, 1);
});

// ---------------------------------------------------------------- forge pilot <ticket>


function withProject(fn: () => Promise<void>): () => Promise<void> {
  return async () => {
    const home = mkdtempSync(join(tmpdir(), "forge-pilot-"));
    mkdirSync(join(home, "agent-forge"), { recursive: true });
    writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
      project: { repositories: { web: { repo: "o/web" }, api: { repo: "o/api" } }, executors: { count: 1 } },
    }));
    const saved = { x: process.env.XDG_CONFIG_HOME, h: process.env.FORGE_HOME, m: process.env.FORGE_MIRRORS };
    process.env.XDG_CONFIG_HOME = home;
    process.env.FORGE_HOME = home;
    process.env.FORGE_MIRRORS = join(home, "mirrors");
    withToken(home);
    try {
      await fn();
    } finally {
      for (const [k, v] of [["XDG_CONFIG_HOME", saved.x], ["FORGE_HOME", saved.h], ["FORGE_MIRRORS", saved.m]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(home, { recursive: true, force: true });
    }
  };
}

const SENT: ExecRule = { match: " hc send --json --if idle t7", stdout: '{"turn":1}' };
const lines = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" "));

test("forge pilot T-3: the ticket asked to the channel, each mirror refreshed, then exactly one line in the Pilot's session", withProject(async () => {
  const ctx = setup([state("idle"), SENT]);
  assert.equal(await cmdPilot(ctx, ["T-3"], {}), 0);
  const l = lines(ctx);
  const ticket = l.findIndex((c) => c.includes(`exec ${CONTROL} --user 1001`) && c.endsWith("forge-team ticket T-3 --json"));
  const web = l.findIndex((c) => c.startsWith("git ") && c.includes("repo-web.git"));
  const api = l.findIndex((c) => c.startsWith("git ") && c.includes("repo-api.git"));
  const send = l.findIndex((c) => c.includes(" hc send --json --if idle t7"));
  assert.ok(ticket >= 0 && web > ticket && api > ticket && send > Math.max(web, api), l.join("\n"));
  assert.equal(ctx.calls[send].at(-1), "[forge] ticket T-3: the human opens it with you");
  assert.deepEqual(runs(ctx), []);
  assert.deepEqual(ctx.out_lines.at(-1), "The Pilot is on T-3: talk to it in its terminal (its Herdr App machine).");
}));

test("a resting Pilot receives on its verified terminal, and a dialog never receives a notice", withProject(async () => {
  const ok = setup([state("done"), { match: " hc send --json t7", stdout: '{"turn":2}' }]);
  assert.equal(await cmdPilot(ok, ["T-3"], {}), 0);
  assert.deepEqual(ok.calls.filter(c => c.includes("send")).map(c => c.slice(c.indexOf("hc"))),
    [["hc", "send", "--json", "t7", "[forge] ticket T-3: the human opens it with you"]]);
  assert.ok(ok.calls.some(c => c.includes("--input-type=module-typescript") && c.at(-1) === "21"));
  assert.equal(runs(ok).length, 0);
  const blocked = setup([state("blocked"), SENT]);
  await assert.rejects(cmdPilot(blocked, ["T-3"], {}), /Pilot session/);
  assert.ok(!blocked.calls.some(c => c.includes("send") || c.includes("kill")));
  const noChild = setup([state("done"), { match: "--input-type=module-typescript", stdout: "null" }]);
  await assert.rejects(cmdPilot(noChild, ["T-3"], {}), /Pilot session/);
  assert.ok(!noChild.calls.some(c => c.includes("send")));
}));

test("an existing Pilot whose send lost its acknowledgement reports an unknown opening", withProject(async () => {
  const ctx = setup([state("working"), { match: " hc send", code: 255 }]);
  assert.equal(await cmdPilot(ctx, ["T-3"], {}), 2);
  assert.equal(ctx.calls.filter(c => c.includes("send")).length, 1);
}));

test("pilot send rejects an invisible prompt and forwards chat input over SSH on stdin", withProject(async () => {
  const { cmdPilotSend } = await import("../cli/lib/commands/pilot.ts");
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
  const ctx = setup([state("done"), { match: " hc send --json t7", stdout: '{"turn":2}' }]);
  for (const text of ["", "<system-reminder>command output</system-reminder>", "/help"]) {
    await assert.rejects(cmdPilotSend(ctx, "host", undefined, text), /message|terminal/i);
  }
  assert.ok(!ctx.calls.some(c => c.includes("send")));
  const text = "use the <Button> component";
  assert.equal(await cmdPilotSend(ctx, "host", undefined, text), 0);
  assert.equal(ctx.calls.at(-1)?.at(-1), text);
  assert.equal(await cmdPilotSend(ctx, "laptop", "forge-local", text), 0);
  assert.ok(ctx.calls.at(-1)?.at(-1)?.endsWith("'forge' 'pilot' 'send'"));
  assert.equal(ctx.execOptions.at(-1)?.input, text);
}));

test("pilot send identifies the refused input before either host access or delivery", withProject(async () => {
  const { cmdPilotSend } = await import("../cli/lib/commands/pilot.ts");
  const ctx = setup([]);
  for (const [text, code] of [
    ["  ", "pilot_message_empty"], ["é".repeat(4097), "pilot_message_too_long"],
    ["ok\u0080", "pilot_message_control"], ["ok\u009f", "pilot_message_control"],
    [" /help", "pilot_message_command"], ["\t!run", "pilot_message_command"],
    ["  [forge] notice", "pilot_message_reserved"], ["\n[forge] notice", "pilot_message_reserved"],
    ["<system-reminder>text</system-reminder>", "pilot_message_markup"],
    ["if x<y and z>w then stop", "pilot_message_markup"],
  ] as const) {
    for (const side of ["laptop", "host"] as const) {
      await assert.rejects(cmdPilotSend(ctx, side, undefined, text), new RegExp("^Error: " + code + ":"));
    }
  }
  assert.deepEqual(ctx.calls, []);
  const ok = setup([state("idle"), SENT]);
  const text = "if x < y and z > w\n\tthen stop";
  assert.equal(await cmdPilotSend(ok, "host", undefined, text), 0);
  assert.equal(ok.calls.at(-1)?.at(-1), text);
}));

test("pilot send names the session refusal and relays only a recognised host reason", withProject(async () => {
  const { cmdPilotSend } = await import("../cli/lib/commands/pilot.ts");
  for (const [status, code] of [["none", "pilot_session_absent"], ["exited", "pilot_session_absent"], ["blocked", "pilot_session_blocked"], ["unknown", "pilot_session_unavailable"]]) {
    const ctx = setup([state(status)]);
    assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour"), 1);
    assert.ok(ctx.err_lines[0]?.startsWith(code + ":"), String(ctx.err_lines));
    assert.ok(!ctx.calls.some(argv => argv.includes("send")));
  }
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
  for (const [remote, expected] of [["pilot_session_blocked: private detail", "pilot_session_blocked:"],
    ["Error: pilot_message_markup: private detail", "pilot_message_markup:"],
    ["SSH banner\nError: pilot_message_command: private detail\n", "pilot_message_command:"],
    ["pilot_message_command: banner\nunknown failure", "The host refused"], ["old host private detail", "The host refused"]]) {
    const ctx = setup([{ match: "'forge' 'pilot' 'send'", code: 1, stderr: remote }]);
    assert.equal(await cmdPilotSend(ctx, "laptop", "forge-local", "Bonjour"), 1);
    assert.ok(ctx.err_lines[0]?.startsWith(expected), String(ctx.err_lines));
    assert.doesNotMatch(ctx.err_lines.join(" "), /private/);
  }
}));

test("pilot send keeps a refusal at delivery distinct from a missing acknowledgement", withProject(async () => {
  const { cmdPilotSend } = await import("../cli/lib/commands/pilot.ts");
  for (const [rule, exit, reason] of [
    [{ match: " hc send", code: 9 }, 1, "pilot_session_blocked:"],
    [{ match: " hc send", code: 11 }, 1, "pilot_session_absent:"],
    [{ match: "--input-type=module-typescript", stdout: "invalid" }, 1, "pilot_session_unavailable:"],
    [{ match: " hc send", stdout: "invalid" }, 2, "Message delivery unconfirmed"],
  ] as const) {
    const ctx = setup([state("idle"), rule]);
    assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour"), exit);
    assert.ok(ctx.err_lines[0]?.startsWith(reason), String(ctx.err_lines));
  }
}));

test("a starting retry never sends to a replacement Claude session", withProject(async () => {
  const ctx = setup([state("done"), { match: " hc send", code: 1, stderr: "is still starting" }]);
  const exec = ctx.exec;
  let reads = 0;
  ctx.exec = (argv, opts) => argv.includes("--input-type=module-typescript")
    ? Promise.resolve({ code: 0, stdout: JSON.stringify("00000000-0000-4000-8000-" + String(++reads).padStart(12, "0")), stderr: "" })
    : exec(argv, opts);
  await assert.rejects(cmdPilot(ctx, ["T-3"], {}), /Pilot session/);
  assert.equal(ctx.calls.filter(c => c.includes("send")).length, 1);
}));

test("a network precondition refusal precedes any attempt to replace the Pilot", withProject(async () => {
  for (const fresh of [false, true]) {
    const ctx = setup([state("none"), { match: "config get agent-control user.forge.egress", stdout: "strict" }, { match: "list -f json", code: 1 }]);
    await assert.rejects(cmdPilot(ctx, ["T-3"], { fresh }), /refusing to start agent-control/);
    assert.ok(!ctx.calls.some(c => c.includes("kill") || c.includes("run")));
  }
}));

test("a failed implicit startup after hc run is unconfirmed", withProject(async () => {
  const ctx = setup([state("none"), { match: "-- hc run", code: 255 }]);
  assert.equal(await cmdPilot(ctx, ["T-3"], {}), 2);
  assert.equal(runs(ctx).length, 1);
}));

test("a fresh Pilot with an unconfirmed notice does not report a refused restart", withProject(async () => {
  const ctx = setup([state("working"), { match: " hc send", code: 10, stderr: "status mismatch" }]);
  assert.equal(await cmdPilot(ctx, ["T-3"], { fresh: true }), 2);
  assert.equal(runs(ctx).length, 1);
  assert.equal(ctx.calls.filter(argv => argv.includes("send")).length, 1);
  assert.deepEqual(ctx.out_lines, []);
}));

test("a failed terminal lookup cannot send a ticket notice or replace the session", withProject(async () => {
  const ctx = setup([{ match: "-- hc get agent", code: 1, stderr: "service unavailable" }, SENT]);
  await assert.rejects(cmdPilot(ctx, ["T-3"], {}), /Pilot session/);
  assert.ok(!ctx.calls.some(argv => argv.includes("send") || argv.includes("kill")));
}));

test("Review Focus 1: a ticket the channel does not know is refused before any git call; a bad id is a usage error", withProject(async () => {
  const ctx = setup([{ match: "forge-team ticket T-9", code: 1, stderr: "forge-team: ticket T-9 not found\n" }]);
  await assert.rejects(cmdPilot(ctx, ["T-9"], {}), /^ForgeError: ticket T-9: forge-team: ticket T-9 not found$|ticket T-9: forge-team: ticket T-9 not found/);
  assert.ok(!lines(ctx).some((c) => c.startsWith("git ")), lines(ctx).join("\n"));
  await assert.rejects(cmdPilot(setup([]), ["nope"], {}), /usage: forge pilot \[<ticket>\]/);
}));

test("decision 84: forge pilot on a ticket prepared on a screen is refused before any mirror, and types nothing", withProject(async () => {
  for (const fresh of [false, true]) {
    const ctx = setup([{ match: "forge-team ticket T-3", stdout: '{"preparation":{"phase":"spec-review"}}' }, state("idle"), SENT]);
    await assert.rejects(cmdPilot(ctx, ["T-3"], { fresh }), /T-3 is prepared on a screen \(phase spec-review\)/);
    assert.ok(!ctx.calls.some(argv => argv.includes("git") || argv.includes("hc")), lines(ctx).join("\n"));
  }
  // Lancé, c'est un ticket comme un autre.
  const launched = setup([{ match: "forge-team ticket T-3", stdout: '{"preparation":{"phase":"launched"}}' }, state("idle"), SENT]);
  assert.equal(await cmdPilot(launched, ["T-3"], {}), 0);
}));

test("Review Focus 2: with a dead Pilot session, hc run comes before hc send", withProject(async () => {
  const ctx = setup([state("exited"), SENT]);
  await cmdPilot(ctx, ["T-3"], {});
  const l = lines(ctx);
  const run = l.findIndex((c) => c.includes("-- hc run "));
  const send = l.findIndex((c) => c.includes(" hc send "));
  assert.ok(run >= 0 && send > run, l.join("\n"));
}));

test("from the laptop, the command sent over SSH is forge pilot T-3 --fresh", withProject(async () => {
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
  const ctx = fakeContext();
  await cmdPilotLaptop(ctx, ["T-3"], { fresh: true });
  assert.ok(lines(ctx).some((c) => c.endsWith("'forge' 'pilot' 'T-3' '--fresh'")), lines(ctx).join("\n"));
}));

test("forge pilot brings the control's clones up to date as aiuser, after the mirrors; a failure is a warning", withProject(async () => {
  const ctx = setup([state("idle"), SENT]);
  await cmdPilot(ctx, ["T-3"], {});
  const l = lines(ctx);
  const mirror = l.findLastIndex((c) => c.startsWith("git ") && c.includes("repo-api.git"));
  for (const repo of ["web", "api"]) {
    const fetch = l.findIndex((c) => c.includes(`exec ${CONTROL} --user 1001`) && c.endsWith(`git -C /workspace/${repo} fetch origin`));
    const checkout = l.findIndex((c) => c.includes(`exec ${CONTROL} --user 1001`) && c.endsWith(`git -C /workspace/${repo} checkout --detach origin/HEAD`));
    assert.ok(fetch > mirror && checkout > fetch, `${repo}\n${l.join("\n")}`);
  }
  const failing = setup([state("idle"), SENT, { match: "git -C /workspace/web fetch origin", code: 1, stderr: "fatal: nope" }]);
  assert.equal(await cmdPilot(failing, ["T-3"], {}), 0);
  assert.ok(failing.err_lines.some((x) => x.startsWith("WARNING:") && x.includes("/workspace/web")), failing.err_lines.join("\n"));
  assert.ok(lines(failing).some((c) => c.includes(" hc send ")));
}));

const conversation = "00000000-0000-4000-8000-000000000001";
const replacement = "00000000-0000-4000-8000-000000000002";

test("a draft for the previous conversation is refused on the same live terminal", async () => {
  const ctx = setup([state("idle"), SENT]);
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Réponse à T-1", replacement), 1);
  assert.match(ctx.err_lines[0]!, /^pilot_conversation_changed:/);
  assert.deepEqual(ctx.out_lines, []);
  assert.ok(!ctx.calls.some(argv => argv.includes("send")));
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Réponse à T-2", conversation), 0);
  assert.equal(ctx.calls.filter(argv => argv.includes("send")).length, 1);
});

test("a blocked replacement is reported as changed, while the same blocked Pilot keeps its dialog refusal", async () => {
  for (const [expected, code] of [[replacement, "pilot_conversation_changed"], [conversation, "pilot_session_blocked"]]) {
    const ctx = setup([state("blocked"), SENT]);
    assert.equal(await cmdPilotSend(ctx, "host", undefined, "Réponse à T-1", expected), 1);
    assert.equal(ctx.err_lines[0]!.split(":")[0], code);
    assert.deepEqual(ctx.out_lines, []);
    assert.ok(!ctx.calls.some(argv => argv.includes("send")));
  }
});

test("an unreadable UUID cannot establish that the draft belongs to a different Pilot", async () => {
  const ctx = setup([state("idle"), { match: "--input-type=module-typescript", stdout: '"unreadable"' }]);
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour", conversation), 1);
  assert.match(ctx.err_lines[0]!, /^pilot_session_unavailable:/);
  assert.ok(!ctx.calls.some(argv => argv.includes("send")));
});

test("the same session UUID accepts either hexadecimal case", async () => {
  const id = "abcdef00-0000-4000-8000-000000000001";
  const ctx = setup([state("idle"), { match: "--input-type=module-typescript", stdout: JSON.stringify(id) }, SENT]);
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour", id.toUpperCase()), 0);
  assert.equal(ctx.calls.filter(argv => argv.includes("send")).length, 1);
});

test("a checked startup retry refuses a different UUID at the same address and PID", async () => {
  const ctx = setup([state("idle"), { match: " hc send", code: 1, stderr: "is still starting" }]);
  const exec = ctx.exec;
  let id = conversation;
  ctx.sleep = async () => { id = replacement; };
  ctx.exec = (argv, opts) => argv.includes("--input-type=module-typescript")
    ? Promise.resolve({ code: 0, stdout: JSON.stringify(id), stderr: "" }) : exec(argv, opts);
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour", conversation), 1);
  assert.match(ctx.err_lines[0]!, /^pilot_conversation_changed:/);
  assert.equal(ctx.calls.filter(argv => argv.includes("send")).length, 1);
});

test("a fresh Pilot cannot replace the recipient while hc holds a checked send behind a draft", async () => {
  const ctx = setup([state("idle"), SENT]), fresh = setup([state("idle")]);
  const exec = ctx.exec;
  let restart: unknown;
  ctx.exec = async (argv, opts) => {
    if (argv.includes("send")) {
      try { restart = await ensurePilot(fresh, { fresh: true }); } catch (error) { restart = error; }
    }
    return exec(argv, opts);
  };
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Réponse à T-1", conversation), 0);
  assert.match(String(restart), /busy|in progress/i);
  assert.ok(!fresh.calls.some(argv => argv.includes("kill") || argv.includes("run")));
  assert.equal(await ensurePilot(fresh, { fresh: true }), "started");
});

test("SSH forwards the UUID and never retries a refused option or confirms unexpected stdout", withProject(async () => {
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
  for (const [result, exit, reason] of [
    [{ code: 1, stderr: "SSH banner\nError: Unknown option '--conversation'" }, 1, /^pilot_conversation_unavailable:/],
    [{ code: 1, stderr: "Error: pilot_conversation_changed: private detail" }, 1, /^pilot_conversation_changed:/],
    [{ code: 0, stdout: "unexpected" }, 2, /unconfirmed/i],
    [{ code: 0 }, 0, undefined],
  ] as const) {
    const ctx = setup([{ match: "'forge' 'pilot' 'send'", ...result }]);
    assert.equal(await cmdPilotSend(ctx, "laptop", "forge-local", "texte", conversation), exit);
    assert.deepEqual(ctx.out_lines, []);
    if (reason) assert.match(ctx.err_lines[0]!, reason);
    assert.deepEqual(ctx.calls.filter(argv => argv[0] === "ssh").map(argv => argv.at(-1)),
      ["'forge' 'pilot' 'send' '--conversation' '" + conversation + "'"]);
    assert.equal(ctx.execOptions.at(-1)?.input, "texte");
  }
}));

test("forge accepts the conversation option only on pilot send and rejects a malformed UUID before delivery", () => {
  for (const [args, diagnostic] of [
    [["pilot", "send", "--conversation", ""], /pilot_conversation_invalid:/],
    [["pilot", "send", "--conversation", conversation + "\n"], /pilot_conversation_invalid:/],
    [["pilot", "messages", "--conversation", conversation], /only goes with pilot send/],
    [["pilot", "send", "--conversation", conversation], /pilot_message_empty:/],
  ] as const) {
    const run = spawnSync(process.execPath, ["cli/forge.ts", ...args], { input: "", encoding: "utf8", env: { ...process.env, FORGE_SIDE: "host" } });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, diagnostic);
  }
});

test("a conditional send refused during --fresh can be retried after the restart", async () => {
  const fresh = setup([state("idle")]), send = setup([state("idle"), SENT]);
  const exec = fresh.exec;
  fresh.exec = async (argv, opts) => {
    if (argv.includes("kill")) {
      assert.equal(await cmdPilotSend(send, "host", undefined, "Bonjour", conversation), 1);
      assert.match(send.err_lines[0]!, /^pilot_busy:.*try again/i);
      assert.deepEqual(send.calls, []);
    }
    return exec(argv, opts);
  };
  assert.equal(await ensurePilot(fresh, { fresh: true }), "started");
  assert.equal(await cmdPilotSend(send, "host", undefined, "Bonjour", conversation), 0);
});

test("a conditional send recovers an orphaned pilot.lock", async () => {
  const lock = join(apiDataDir(), "pilot.lock");
  const pid = spawnSync("sh", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
  assert.match(pid, /^[1-9]\d*$/);
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "owner"), `${pid} ${randomUUID()}\n`);
  const ctx = setup([state("idle"), SENT]);
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour", conversation), 0);
  assert.equal(ctx.calls.filter(c => c.includes("send")).length, 1);
  assert.equal(existsSync(lock), false);
});

test("an invalid or inaccessible Pilot lock refuses before typing, naming the host path", async () => {
  const lock = join(apiDataDir(), "pilot.lock");
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "owner"), "malformed");
  for (const damagedParent of [false, true]) {
    if (damagedParent) {
      rmSync(apiDataDir(), { recursive: true });
      writeFileSync(apiDataDir(), "not a directory");
    }
    const ctx = setup([state("idle"), SENT]);
    assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour", conversation), 1);
    assert.match(ctx.err_lines[0]!, /^pilot_lock_error:/);
    assert.ok(ctx.err_lines[0]!.includes(lock), ctx.err_lines[0]);
    assert.deepEqual(ctx.calls, []);
    assert.deepEqual(ctx.out_lines, []);
  }
});

test("a delayed hc send uses the remaining host budget, releases the lock and stays unconfirmed", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const ctx = setup([state("idle"), { match: " hc send", code: 124, timedOut: true }]);
  const exec = ctx.exec;
  const submits: { argv: string[]; budget?: number }[] = [];
  ctx.exec = (argv, opts) => {
    if (argv.includes("send")) {
      submits.push({ argv, budget: opts?.timeoutMs });
    } else now += 1_000;
    return exec(argv, opts);
  };
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour", conversation), 2);
  assert.equal(submits.length, 1);
  const { argv, budget } = submits[0];
  assert.ok(budget && budget > 0 && budget <= 120_000 - now, "host client has the remaining time");
  const remote = argv.slice(argv.indexOf("--") + 1, argv.indexOf("hc"));
  assert.deepEqual(remote.slice(0, 2), ["timeout", "--signal=KILL"]);
  assert.match(remote[2], /^([0-9.]+)s$/);
  assert.ok(Number.parseFloat(remote[2]) * 1000 <= budget);
  assert.equal(ctx.calls.filter(c => c.includes("send")).length, 1);
  assert.equal(existsSync(join(apiDataDir(), "pilot.lock")), false);
});

test("an expired budget after hc explicitly refused a starting terminal never submits again", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const ctx = setup([state("idle"), { match: " hc send", code: 1, stderr: "is still starting" }]);
  ctx.sleep = async () => { now += 120_000; };
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour", conversation), 1);
  assert.match(ctx.err_lines[0]!, /^pilot_send_timeout:/);
  assert.equal(ctx.calls.filter(c => c.includes("send")).length, 1);
  assert.equal(existsSync(join(apiDataDir(), "pilot.lock")), false);
});

test("SSH carries the engine deadline and a late host refuses before touching the terminal", withProject(async () => {
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
  const previous = process.env.FORGE_PILOT_DEADLINE_MS;
  try {
    const end = String(Number(process.hrtime.bigint() / 1_000_000n) + 60_000);
    const boot = randomUUID();
    process.env.FORGE_PILOT_DEADLINE_MS = end;
    const laptop = setup([
      { match: "/proc/uptime", stdout: `${boot}\n17.00 2.00\n` },
      { match: "'forge' 'pilot' 'send'", code: 1, stderr: "pilot_busy: private" },
    ]);
    assert.equal(await cmdPilotSend(laptop, "laptop", "forge-local", "texte", conversation), 1);
    const command = laptop.calls.at(-1)?.at(-1) ?? "";
    assert.ok(command.includes(`'FORGE_PILOT_BOOT_ID=${boot}'`), command);
    assert.ok(command.endsWith("'--bounded-pilot'"), command);
    const remoteEnd = Number(/'FORGE_PILOT_DEADLINE_MS=(\d+)'/.exec(command)?.[1]);
    assert.ok(remoteEnd > 17_000 && remoteEnd <= 77_000, command);
    assert.match(laptop.err_lines[0]!, /^pilot_busy:/);
    assert.doesNotMatch(laptop.err_lines[0]!, /private/);
    process.env.FORGE_PILOT_DEADLINE_MS = "0";
    const host = setup([state("idle"), SENT]);
    assert.equal(await cmdPilotSend(host, "host", undefined, "texte", conversation), 1);
    assert.match(host.err_lines[0]!, /^pilot_send_timeout:/);
    assert.deepEqual(host.calls, []);
    assert.equal(existsSync(join(apiDataDir(), "pilot.lock")), false);
  } finally {
    if (previous === undefined) delete process.env.FORGE_PILOT_DEADLINE_MS;
    else process.env.FORGE_PILOT_DEADLINE_MS = previous;
  }
}));

test("the startup precondition under the Pilot lock has a deadline before any terminal change", async () => {
  const fresh = setup([state("idle")]);
  const exec = fresh.exec;
  let budget: number | undefined;
  fresh.exec = (argv, opts) => {
    if (argv.includes("user.forge.egress")) {
      budget = opts?.timeoutMs;
      return Promise.resolve({ code: 124, timedOut: true, stderr: "", stdout: "" });
    }
    return exec(argv, opts);
  };
  await assert.rejects(ensurePilot(fresh, { fresh: true }), /timed out/);
  assert.ok(budget && budget <= 120_000, "the precondition is bounded on the host");
  assert.ok(!fresh.calls.some(c => c.includes("kill") || c.includes("run")));
  assert.equal(existsSync(join(apiDataDir(), "pilot.lock")), false);
});

test("an unconditioned console chat reports the deadline refusal after hc rejected the first attempt", async t => {
  const prior = process.env.FORGE_PILOT_DEADLINE_MS;
  process.env.FORGE_PILOT_DEADLINE_MS = String(Number(process.hrtime.bigint() / 1_000_000n) + 60_000);
  t.after(() => {
    if (prior === undefined) delete process.env.FORGE_PILOT_DEADLINE_MS;
    else process.env.FORGE_PILOT_DEADLINE_MS = prior;
  });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const ctx = setup([state("idle"), { match: " hc send", code: 1, stderr: "is still starting" }]);
  ctx.sleep = async () => { now += 120_000; };
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour"), 1);
  assert.match(ctx.err_lines[0]!, /^pilot_send_timeout:/);
  assert.equal(ctx.calls.filter(c => c.includes("send")).length, 1);
});

test("a fresh opening cannot replace a Pilot after a delayed launch or a reboot between SSH calls", withProject(async () => {
  const old = process.env.FORGE_PILOT_DEADLINE_MS, oldBoot = process.env.FORGE_PILOT_BOOT_ID;
  const boot = randomUUID();
  try {
    process.env.FORGE_PILOT_DEADLINE_MS = "20000";
    process.env.FORGE_PILOT_BOOT_ID = boot;
    for (const [bootSeen, uptime] of [[boot, "23.45"], [randomUUID(), "0.91"]]) {
      const ctx = setup([state("idle"), SENT, { match: "/proc/uptime", stdout: `${bootSeen}\n${uptime} 0.03\n` }]);
      await assert.rejects(cmdPilot(ctx, ["T-3"], { fresh: true }), /deadline|timed out/i);
      assert.ok(!ctx.calls.some(argv => argv.includes("kill") || argv.includes("run") || argv.includes("send")));
      assert.equal(existsSync(join(apiDataDir(), "pilot.lock")), false);
    }
    saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
    delete process.env.FORGE_PILOT_BOOT_ID;
    process.env.FORGE_PILOT_DEADLINE_MS = String(Number(process.hrtime.bigint() / 1_000_000n) + 10_000);
    const laptop = setup([{ match: "/proc/uptime", stdout: `${boot}\n9311.02 0.00\n` }]);
    await cmdPilotLaptop(laptop, ["T-3"], { fresh: true, host: "forge-local" });
    assert.ok(laptop.attachCalls[0].argv.at(-1)?.includes(`'FORGE_PILOT_BOOT_ID=${boot}'`));
    assert.ok(laptop.attachCalls[0].argv.at(-1)?.endsWith("'--bounded-pilot'"));
  } finally {
    if (old === undefined) delete process.env.FORGE_PILOT_DEADLINE_MS;
    else process.env.FORGE_PILOT_DEADLINE_MS = old;
    if (oldBoot === undefined) delete process.env.FORGE_PILOT_BOOT_ID;
    else process.env.FORGE_PILOT_BOOT_ID = oldBoot;
  }
}));

test("a successful SSH probe can consume the remaining deadline and expiry refuses without submitting", async t => {
  const { remotePilotEnv } = await import("../cli/lib/pilot-deadline.ts");
  const { PilotRefusal } = await import("../cli/lib/pilot.ts");
  const old = process.env.FORGE_PILOT_DEADLINE_MS;
  let now = 100_000;
  t.mock.method(process.hrtime, "bigint", () => BigInt(now) * 1_000_000n);
  process.env.FORGE_PILOT_DEADLINE_MS = "130000";
  try {
    let budget: number | undefined;
    const host = { name: "test", kind: "remote", address: "example", port: 22, user: "u", admin: "u", adminKey: "/k", exposure: "public", done: [] } as const;
    const ctx = fakeContext();
    ctx.exec = async (_argv, opts) => {
      budget = opts?.timeoutMs;
      now += 30_000;
      return { code: 0, stdout: `${randomUUID()}\n20.00 0.03\n`, stderr: "" };
    };
    const refusal = new PilotRefusal("pilot_send_timeout");
    await assert.rejects(remotePilotEnv(ctx, { ...host, done: [] }, refusal), error => error === refusal);
    assert.equal(budget, 30_000);
  } finally {
    if (old === undefined) delete process.env.FORGE_PILOT_DEADLINE_MS;
    else process.env.FORGE_PILOT_DEADLINE_MS = old;
  }
});

test("a host waking during identity lookup refuses before handing text to hc", async t => {
  let uptime = 10;
  t.mock.method(os, "uptime", () => uptime);
  const ctx = setup([state("idle"), SENT]), exec = ctx.exec;
  ctx.exec = (argv, opts) => {
    if (argv.includes("--input-type=module-typescript")) uptime += 200;
    return exec(argv, opts);
  };
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour", conversation), 1);
  assert.match(ctx.err_lines[0]!, /^pilot_send_timeout:/);
  assert.ok(!ctx.calls.some(argv => argv.includes("send")));
  assert.equal(existsSync(join(apiDataDir(), "pilot.lock")), false);
});

test("on waking during a blocked submission, Forge kills the client and releases the lock", async t => {
  let uptime = 10, sends = 0;
  t.mock.method(os, "uptime", () => uptime);
  const ctx = setup([state("idle")]), exec = ctx.exec;
  ctx.exec = (argv, opts) => {
    if (!argv.includes("send")) return exec(argv, opts);
    sends++;
    const pending = createContext().exec([process.execPath, "-e", 'setTimeout(() => console.log(JSON.stringify({turn: 1})), 2200)'], opts);
    setImmediate(() => { uptime += 200; });
    return pending;
  };
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour", conversation), 2);
  assert.equal(sends, 1);
  assert.equal(existsSync(join(apiDataDir(), "pilot.lock")), false);
});

test("a host waking after refreshing the clones cannot start an expired fresh Pilot", withProject(async () => {
  const prior = process.env.FORGE_PILOT_DEADLINE_MS, priorBoot = process.env.FORGE_PILOT_BOOT_ID;
  const boot = randomUUID();
  let uptime = 10;
  const readUptime = os.uptime;
  try {
    os.uptime = () => uptime;
    process.env.FORGE_PILOT_BOOT_ID = boot;
    process.env.FORGE_PILOT_DEADLINE_MS = "23000";
    const ctx = setup([state("idle"), SENT, { match: "/proc/uptime", stdout: `${boot}\n10.00 3.00\n` }]);
    const exec = ctx.exec;
    ctx.exec = (argv, opts) => {
      if (argv.includes("checkout")) uptime += 100;
      return exec(argv, opts);
    };
    await assert.rejects(cmdPilot(ctx, ["T-3"], { fresh: true }), /deadline/);
    assert.ok(!ctx.calls.some(argv => argv.includes("kill") || argv.includes("run") || argv.includes("send")));
  } finally {
    os.uptime = readUptime;
    if (prior === undefined) delete process.env.FORGE_PILOT_DEADLINE_MS;
    else process.env.FORGE_PILOT_DEADLINE_MS = prior;
    if (priorBoot === undefined) delete process.env.FORGE_PILOT_BOOT_ID;
    else process.env.FORGE_PILOT_BOOT_ID = priorBoot;
  }
}));

test("a manual chat keeps waiting for a draft after 120 seconds and reports the receipt", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const ctx = setup([state("idle"), SENT]), exec = ctx.exec;
  let attempts = 0;
  ctx.exec = (argv, opts) => {
    if (argv.includes("send") && ++attempts === 1) {
      return Promise.resolve({ code: 1, stderr: "is still starting", stdout: "" });
    }
    return exec(argv, opts);
  };
  ctx.sleep = async () => { now += 121_000; };
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour"), 0, ctx.err_lines.join("\n"));
  assert.equal(attempts, 2);
  assert.deepEqual(ctx.out_lines, []);
  assert.deepEqual(ctx.err_lines, []);
  const i = ctx.calls.findIndex(argv => argv.includes("send"));
  assert.equal(ctx.execOptions[i]?.timeoutMs, undefined);
  assert.deepEqual(ctx.calls[i].slice(ctx.calls[i].indexOf("--")), ["--", "hc", "send", "--json", "--if", "idle", "t7", "Bonjour"]);
});

test("a ticket opened manually waits for the absent Pilot and sends the notice without a time budget", withProject(async () => {
  const ctx = setup([state("none"), SENT]), exec = ctx.exec;
  ctx.exec = (argv, opts) => {
    if (argv.includes("hc") && argv.includes("get") && !runs(ctx).length && opts?.timeoutMs) {
      return Promise.resolve({ code: 124, timedOut: true, stdout: "", stderr: "" });
    }
    return exec(argv, opts);
  };
  assert.equal(await cmdPilot(ctx, ["T-3"], {}), 0);
  assert.equal(runs(ctx).length, 1);
  const send = ctx.calls.find(argv => argv.includes("send"))!;
  assert.ok(!send.includes("timeout"));
  assert.deepEqual(ctx.out_lines, ["The Pilot is on T-3: talk to it in its terminal (its Herdr App machine)."]);
}));

test("a legacy Pilot lock with a live PID gives the operator a path and a process check", async () => {
  const lock = join(apiDataDir(), "pilot.lock");
  const owner = `${process.pid} ${randomUUID()}\n`;
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "owner"), owner);
  const ctx = setup([state("idle"), SENT]);
  assert.equal(await cmdPilotSend(ctx, "host", undefined, "Bonjour", conversation), 1);
  assert.match(ctx.err_lines[0]!, /^pilot_busy:/);
  assert.match(ctx.err_lines[0]!, /pilot\.lock\/owner/);
  assert.match(ctx.err_lines[0]!, /PID/);
  assert.doesNotMatch(ctx.err_lines[0]!, /remove|delete/i);
  assert.deepEqual(ctx.calls, []);
  assert.equal(readFileSync(join(lock, "owner"), "utf8"), owner);
});

test("a failed clock probe exits 2 before a second SSH command on send and fresh", withProject(async () => {
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
  const calls = join(dataHome, "calls");
  writeFileSync(join(dataHome, "ssh"), '#!/bin/sh\necho "$*" >> "$CALLS"\nexit "$PROBE_EXIT"\n', { mode: 0o700 });
  for (const [args, probeExit] of [[["send"], "255"], [["T-3", "--fresh"], "1"], [["send"], "0"]] as const) {
    writeFileSync(calls, "");
    const result = spawnSync(process.execPath, [join(import.meta.dirname, "../cli/forge.ts"), "pilot", ...args, "--bounded-pilot", "--host", "forge-local"], {
      encoding: "utf8", input: "Bonjour", env: { ...process.env, FORGE_SIDE: "laptop", PATH: dataHome + ":" + process.env.PATH,
        CALLS: calls, PROBE_EXIT: probeExit, FORGE_PILOT_DEADLINE_MS: String(Number(process.hrtime.bigint() / 1_000_000n) + 60_000) },
    });
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /^Error: pilot_host_unreachable:/);
    const commands = readFileSync(calls, "utf8").trim().split("\n");
    assert.equal(commands.length, 1);
    assert.match(commands[0], /'cat'.*'\/proc\/uptime'/);
  }
}));

test("the laptop relays only a confirmed pre-action probe failure from the host", withProject(async () => {
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
  const prior = process.env.FORGE_PILOT_DEADLINE_MS;
  process.env.FORGE_PILOT_DEADLINE_MS = String(Number(process.hrtime.bigint() / 1_000_000n) + 60_000);
  try {
    for (const [stdout, exit, expected] of [["", 2, /^pilot_host_unreachable:/], ["partial", 2, /unconfirmed/i], ["", 255, /unconfirmed/i]] as const) {
      const ctx = setup([{ match: "/proc/uptime", stdout: `${randomUUID()}\n17.00 2.00\n` },
        { match: "'forge' 'pilot' 'send'", stdout, code: exit, stderr: "Error: pilot_host_unreachable: private" }]);
      assert.equal(await cmdPilotSend(ctx, "laptop", "forge-local", "texte", conversation), 2);
      assert.match(ctx.err_lines[0]!, expected);
      assert.doesNotMatch(ctx.err_lines[0]!, /private/);
      assert.equal(ctx.calls.length, 2);
    }
  } finally {
    if (prior === undefined) delete process.env.FORGE_PILOT_DEADLINE_MS;
    else process.env.FORGE_PILOT_DEADLINE_MS = prior;
  }
}));

test("an implicit restart reports the historical busy message if another command owns the lock", async () => {
  const lock = join(apiDataDir(), "pilot.lock");
  const ctx = setup([state("none")]);
  const { withMissionLock } = await import("../cli/lib/api/mission-lock.ts");
  await withMissionLock(async () => {
    await assert.rejects(ensurePilot(ctx), { message: "the Pilot is busy with a conversation change or a message delivery" });
    assert.deepEqual(runs(ctx), []);
  }, { path: lock });
});

test("a silent clock probe killed by the real deadline reports an unreachable host for send and fresh", withProject(async () => {
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
  const prior = process.env.FORGE_PILOT_DEADLINE_MS;
  const { HostUnreachable } = await import("../cli/lib/laptop/remote.ts");
  try {
    for (const action of ["send", "fresh"]) {
      const ctx = setup([]), real = createContext();
      let probes = 0;
      ctx.exec = (argv, opts) => {
        assert.match(argv.at(-1)!, /'cat'.*'\/proc\/uptime'/);
        probes++;
        return real.exec([process.execPath, "-e", "setInterval(() => {}, 60000)"], opts);
      };
      process.env.FORGE_PILOT_DEADLINE_MS = String(Number(process.hrtime.bigint() / 1_000_000n) + 150);
      const run = action === "send" ? cmdPilotSend(ctx, "laptop", "forge-local", "texte", conversation)
        : cmdPilotLaptop(ctx, ["T-3"], { host: "forge-local", fresh: true });
      await assert.rejects(run, (error: Error) => error instanceof HostUnreachable && error.message.startsWith("pilot_host_unreachable:"));
      assert.equal(probes, 1);
      assert.deepEqual(ctx.attachCalls, []);
      assert.deepEqual(ctx.out_lines, []);
    }
  } finally {
    if (prior === undefined) delete process.env.FORGE_PILOT_DEADLINE_MS;
    else process.env.FORGE_PILOT_DEADLINE_MS = prior;
  }
}));

// ---------------------------------------------------------------- forge pilot, sans ticket (forge init)

test("forge pilot without a ticket starts the Pilot's session on none, and types nothing", withProject(async () => {
  const ctx = setup([state("none"), SENT]);
  assert.equal(await cmdPilot(ctx, [], {}), 0);
  assert.equal(runs(ctx).length, 1);
  assert.ok(!lines(ctx).some((c) => c.includes("-- hc send ")), lines(ctx).join("\n"));
  // No mirror refreshed: no GitHub connection.
  assert.ok(!lines(ctx).some((c) => c.startsWith("git ") && c.includes("repo-")), lines(ctx).join("\n"));
}));

test("forge pilot without a ticket while a session runs: exit 3, nothing started; with a brief, one line naming it", withProject(async () => {
  const running = setup([state("working"), SENT]);
  assert.equal(await cmdPilot(running, [], {}), 3);
  assert.deepEqual(runs(running), []);
  const told = setup([state("working"), { match: " hc send --json --if working t7", stdout: '{"turn":1}' }]);
  assert.equal(await cmdPilot(told, [], { brief: "product/first-brief.md" }), 0);
  const send = told.calls.find((c) => c.join(" ").includes("-- hc send "))!;
  assert.match(send.at(-1)!, /^\[forge\] brief product\/first-brief\.md: /);
  await assert.rejects(cmdPilot(setup([]), [], { brief: "../x" }), /not a brief/);
}));

test("from the laptop, forge pilot without a ticket goes without the agent; a running session falls back to the ticket menu", withProject(async () => {
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
  const ctx = fakeContext();
  assert.equal(await cmdPilotLaptop(ctx, [], {}), 0);
  const sent = lines(ctx).find((c) => c.endsWith("'forge' 'pilot'"))!;
  assert.ok(sent && !sent.includes(" -A "), lines(ctx).join("\n"));
  const busy = fakeContext({ attachRules: [{ match: "'forge' 'pilot'", code: 3 }], rules: [rpcRefuses("tickets.list", "refused", "no ticket")] });
  await assert.rejects(cmdPilotLaptop(busy, [], {}), /no ticket/);
}));

// Relecture du mainteneur (#234, point 5) : une session démarrée sans ticket
// dit comment en ouvrir un.
test("forge pilot without a ticket, the session started: it says how to open a ticket", withProject(async () => {
  const ctx = setup([state("none"), SENT]);
  assert.equal(await cmdPilot(ctx, [], {}), 0);
  assert.match(ctx.out_lines.join("\n"), /Started the Pilot's session[^]*forge pilot <ticket>/);
}));

test("the first brief only goes to a verified Pilot and an uncertain receipt is never retried", withProject(async () => {
  const opts = { brief: "product/first.md" };
  const blocked = setup([state("blocked"), SENT]);
  await assert.rejects(cmdPilot(blocked, [], opts), /Pilot session/);
  assert.ok(!blocked.calls.some(c => c.includes("send") || c.includes("kill")));
  const lost = setup([state("working"), { match: " hc send", code: 255 }]);
  assert.equal(await cmdPilot(lost, [], opts), 2);
  assert.equal(lost.calls.filter(c => c.includes("send")).length, 1);
  assert.deepEqual(lost.out_lines, []);
}));

test("a ticketless startup that loses hc run confirmation returns 2 without sending the first brief", withProject(async () => {
  const lost = setup([state("none"), { match: "-- hc run", code: 255 }]);
  assert.equal(await cmdPilot(lost, [], { brief: "product/first.md" }), 2);
  assert.equal(runs(lost).length, 1);
  assert.ok(!lost.calls.some(c => c.includes("send")));
  assert.deepEqual(lost.out_lines, []);
}));

test("a ticketless probe cannot report a running Pilot after a timeout or an expired observation", withProject(async () => {
  const oldDeadline = process.env.FORGE_PILOT_DEADLINE_MS, oldBoot = process.env.FORGE_PILOT_BOOT_ID;
  const boot = randomUUID(), readUptime = os.uptime;
  try {
    process.env.FORGE_PILOT_BOOT_ID = boot;
    process.env.FORGE_PILOT_DEADLINE_MS = "40000";
    for (const delayedLookup of [1, 2, 3]) {
      for (const timedOut of [true, false]) {
        let uptime = 10, lookups = 0;
        os.uptime = () => uptime;
        const ctx = setup([state("none"), { match: "/proc/uptime", stdout: `${boot}\n10.00 0.00\n` }]);
        const exec = ctx.exec;
        ctx.exec = async (argv, opts) => {
          if (argv.includes("hc") && argv.includes("get") && ++lookups === delayedLookup) {
            if (timedOut) return { code: 124, timedOut: true, stdout: "", stderr: "" };
            uptime = 41;
            return { code: 0, stdout: state("working").stdout!, stderr: "" };
          }
          return exec(argv, opts);
        };
        await assert.rejects(cmdPilot(ctx, [], {}), /deadline|verify/i);
        assert.deepEqual(ctx.out_lines, []);
        assert.ok(!ctx.calls.some(c => c.includes("run") || c.includes("send") || c.includes("kill")));
        assert.equal(lookups, delayedLookup);
      }
    }
  } finally {
    os.uptime = readUptime;
    if (oldDeadline === undefined) delete process.env.FORGE_PILOT_DEADLINE_MS;
    else process.env.FORGE_PILOT_DEADLINE_MS = oldDeadline;
    if (oldBoot === undefined) delete process.env.FORGE_PILOT_BOOT_ID;
    else process.env.FORGE_PILOT_BOOT_ID = oldBoot;
  }
}));

test("a manual ticketless opening requires a successful session lookup before offering the menu", withProject(async () => {
  for (const failedLookup of [1, 2, 3]) {
    const ctx = setup([state("none")]), exec = ctx.exec;
    let lookups = 0;
    ctx.exec = async (argv, opts) => {
      if (argv.includes("hc") && argv.includes("get") && ++lookups === failedLookup) {
        return { code: 1, stdout: "", stderr: "core unavailable" };
      }
      return exec(argv, opts);
    };
    await assert.rejects(cmdPilot(ctx, [], {}), /verify/i);
    assert.equal(lookups, failedLookup);
    assert.deepEqual(ctx.out_lines, []);
    assert.ok(!ctx.calls.some(c => c.includes("run") || c.includes("kill") || c.includes("send")));
  }
}));

test("a ticketless opening recognizes a live launcher whose agent status has not arrived", withProject(async () => {
  const ctx = setup([{ match: "-- hc get agent", stdout: '{"state":"live","argv":["forge-agent"],"status":null}' }]);
  assert.equal(await cmdPilot(ctx, [], {}), 3);
  assert.ok(!ctx.calls.some(c => c.includes("kill") || c.includes("run") || c.includes("send")));
}));
