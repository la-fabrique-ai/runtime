// The stand-in `ssh` of the engine's tests, written once: it answers `forge rpc` (the protocol,
// docs/superpowers/specs/2026-12-06-host-rpc-design.md) from the files of the test's home and records each request in
// `<home>/calls`. Two ways to run it: as the `ssh` program first on a process's PATH (`runFakeSsh`, for a test whose proof
// is the process) and, in the test's own process, as the child the engine's `spawn("ssh", …)` gets (`fakeSshChild`, installed
// by tests/console-engine-host.ts), which spares the two Node processes each call of the protocol costs.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";

export type FakeHost = { home: string; hosts: string[] };
/** What a call ends with: an exit code (and what it says on stderr), or nothing yet. */
type Outcome = { code: number; stderr?: string } | null;

class Call {
  readonly session: boolean;
  private host: string;
  private dir: string;
  private args: string[];
  private fake: FakeHost;
  constructor(fake: FakeHost, args: string[]) {
    this.fake = fake;
    this.args = args;
    this.host = args[args.indexOf("--") - 1]!;
    this.session = args.some((a) => /rpc.*--session/.test(a));
    this.dir = fake.hosts.length === 1 ? fake.home : fake.home + "/" + this.host;
  }
  /** The shared connection is always there (the door asks, src/services/host/gate.ts). */
  get check(): boolean { return this.args.includes("-O"); }
  /** T-241.3: a host whose folder holds a file `closed` has its shared connection closed: `ssh -O check <host>` fails (255), as ssh does. */
  get closed(): boolean {
    const host = this.args[this.args.length - 1]!;
    return existsSync((this.fake.hosts.length === 1 ? this.fake.home : this.fake.home + "/" + host) + "/closed");
  }
  private file = (name: string) => this.dir + "/" + name + ".json";
  private read = (name: string) => JSON.parse(readFileSync(this.file(name), "utf8"));
  private ok = (data: unknown) => ({ v: 1, ok: true, data });
  /** The host is offline, unknown, or older than the protocol (or its sessions). */
  gate(): Outcome {
    if (!this.fake.hosts.includes(this.host) || existsSync(this.dir + "/offline")) return { code: 255 };
    if (existsSync(this.dir + "/outdated")) return { code: 1, stderr: this.session ? "Error: Unknown option '--session'" : "Error: unknown command 'rpc'" };
    return null;
  }
  /** One request: recorded, then answered. `before` runs after the record (an isolated request is gated by it). */
  serve(req: { verb: string; params?: Record<string, unknown>; by?: string; id?: string }, before: () => Outcome = () => null): { outcome: Outcome; line?: string } {
    appendFileSync(this.fake.home + "/calls", JSON.stringify({ host: this.host, verb: req.verb, params: req.params ?? {}, ...(req.by ? { by: req.by } : {}), forward: this.args.includes("-A") }) + "\n");
    const refused = before();
    if (refused) return { outcome: refused };
    let answer: any;
    if (existsSync(this.file(req.verb))) {
      answer = this.read(req.verb);
      if (Array.isArray(answer)) {
        const n = Number(existsSync(this.file(req.verb + ".n")) ? readFileSync(this.file(req.verb + ".n"), "utf8") : "0");
        writeFileSync(this.file(req.verb + ".n"), String(n + 1));
        answer = answer[Math.min(n, answer.length - 1)];
      }
      if (answer && typeof answer === "object" && !("v" in answer) && !("exit" in answer)) answer = this.ok(answer);
    } else if (req.verb === "project.read") answer = this.ok({ project: { repositories: {}, executors: { count: 1, memory: null }, control: { memory: null } },
      vm: false, host: { memoryBytes: 1, cpus: 1, reserveBytes: 0 }, bases: {}, read: {}, studio: null });
    else if (req.verb === "tickets.list") answer = this.ok(this.read("tickets"));
    else if (req.verb === "status") answer = this.ok(this.read("status"));
    else if (req.verb === "ticket.read") {
      answer = existsSync(this.file("ticket-" + req.params!.id)) ? this.ok(this.read("ticket-" + req.params!.id))
        : { v: 1, ok: false, error: { code: "not-found", message: "ticket not found: " + req.params!.id } };
    } else if (req.verb === "pilot.start") answer = this.ok({ running: false });
    else if (req.verb.startsWith("pilot.")) answer = this.ok({});
    else answer = this.ok({ ticket: req.params?.id ?? "T-1", already: false, phase: null, pilot: null });
    if ("exit" in answer) return { outcome: { code: answer.exit, stderr: answer.stderr } };
    return { outcome: null, line: JSON.stringify(req.id === undefined ? answer : { ...answer, id: req.id }) };
  }
}

/** The fake as the `ssh` program: `args` are its argv, stdin and stdout its own. */
export async function runFakeSsh(fake: FakeHost, args: string[]): Promise<void> {
  const call = new Call(fake, args);
  const end = (o: Outcome) => { if (o?.stderr) console.error(o.stderr); process.exit(o?.code ?? 0); };
  if (call.check) process.exit(call.closed ? 255 : 0);
  if (call.session) {
    const refused = call.gate();
    if (refused) end(refused);
    for await (const l of createInterface({ input: process.stdin })) {
      const r = call.serve(JSON.parse(l));
      if (r.outcome) end(r.outcome);
      console.log(r.line);
    }
  } else {
    const r = call.serve(JSON.parse(await text(process.stdin)), () => call.gate());
    if (r.outcome) end(r.outcome);
    console.log(r.line);
  }
}

/** The fake as a child of `spawn`: what the engine's context reads (stdout and stderr streams, `close`, a stdin to write). */
export function fakeSshChild(fake: FakeHost, args: string[]): any {
  const call = new Call(fake, args);
  const child: any = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = undefined;
  child.unref = () => {};
  child.kill = () => true;
  let over = false;
  const finish = (o: Outcome) => {
    if (over) return;
    over = true;
    if (o?.stderr) child.stderr.write(o.stderr + "\n");
    child.stdout.end();
    child.stderr.end();
    child.stdin.destroy();
    setImmediate(() => child.emit("close", o?.code ?? 0, null));
  };
  const run = (work: () => void) => { try { work(); } catch (e) { child.emit("error", e); finish({ code: 1 }); } };
  if (call.check) { child.stdin.resume(); setImmediate(() => finish({ code: call.closed ? 255 : 0 })); return child; }
  if (call.session) {
    const refused = call.gate();
    if (refused) { child.stdin.resume(); setImmediate(() => finish(refused)); return child; }
    const rl = createInterface({ input: child.stdin });
    rl.on("line", (l) => run(() => {
      if (over) return;
      const r = call.serve(JSON.parse(l));
      if (r.outcome) finish(r.outcome); else child.stdout.write(r.line + "\n");
    }));
    rl.on("close", () => finish({ code: 0 }));
    return child;
  }
  let input = "";
  child.stdin.setEncoding("utf8");
  child.stdin.on("data", (c: string) => { input += c; });
  child.stdin.on("end", () => run(() => {
    const r = call.serve(JSON.parse(input), () => call.gate());
    if (r.outcome) finish(r.outcome); else { child.stdout.write(r.line + "\n"); finish(null); }
  }));
  return child;
}
