// T-48: the console's « Annuler une sous-tâche » (pick, say why, then a yes or a no) and the sub-tasks it names as stacked
// on the one chosen, which must be those the channel counts (cancelSubtask in containers/control/src/orchestrator/channel.ts:
// the later ones of the repository's stack and the fixes written on it), or the confirmation could not be sent.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const STAND_IN = "export class View {}; const H = (globalThis.__herdr ??= {});"
  + " const none = (name) => (...args) => { if (H[name]) return H[name](...args); throw new Error('not in Herdr App'); };"
  + " export const div = none('div'), svg = none('svg'), v_flex = none('v_flex'), h_flex = none('h_flex'), exec = none('exec'), notify = none('notify'), props = none('props'), run = none('run'), terminals = none('terminals'), pickFolder = none('pickFolder'), layout = none('layout'), nextCommand = none('nextCommand'), setShared = none('setShared'), shared = none('shared'), hc = none('hc'), home = none('home'), openOverlay = none('openOverlay'), closeOverlay = none('closeOverlay'), appHome = none('appHome'), readTextFile = none('readTextFile'), writeTextFile = none('writeTextFile'), settings = none('settings'), window = none('window'), checking = () => true;"
  + " export const TextView = { markdown: (...args) => none('markdown')(...args) }, Input = { new: (...args) => none('input')(...args) }, InputState = {}, Textarea = { new: (...args) => none('input')(...args) }, TextareaState = {}, ScrollHandle = {}, Scrollbar = { horizontal: (...args) => none('div')(...args) }, Popover = { new: (...args) => none('popover')(...args) };";
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN)}`, shortCircuit: true };
    return next(specifier, context);
  },
});

const lib = await import(new URL("../console/screen/main.ts", import.meta.url).href) as Record<string, any>;
lib.useOneShotEngine(); // these tests play their own engine, one action per call
const Console = lib.default as new () => any;
const H = ((globalThis as any).__herdr ??= {}) as Record<string, unknown>;

/** A drawing that records the ids it was given, their labels and their click handlers. */
interface Drawn { id?: string; label?: string; click?: (cx: unknown) => void }
function drawing() {
  const found: Drawn[] = [];
  const make = (): any => {
    const mine: Drawn = {};
    const self: any = new Proxy(function () {}, {
      get: (_t, name) => {
        if (name === "__node") return mine;
        if (name === "id") return (id: string) => { mine.id = id; found.push(mine); return self; };
        if (name === "on_click") return (fn: (event: unknown, cx: unknown) => void) => { mine.click = (cx) => fn({}, cx); return self; };
        if (name === "child" || name === "children") return (...kids: any[]) => { for (const k of kids.flat()) if (typeof k === "string") { mine.label = k; if (!found.includes(mine)) found.push(mine); } return self; };
        return () => self;
      },
    });
    return self;
  };
  Object.assign(H, { div: make, h_flex: make, v_flex: make, input: () => make() });
  return found;
}

const plan = (tickets: object[]) => ({ found: [], testMinutes: 0, validationMinutes: 0, advice: "", team: [], tickets });
const sub = (id: string, over: object = {}) => ({ id, status: "ready", kind: "implementation", title: id, change: "", how: "", covers: [], after: [], minutes: 0, sensitive: false, parallel: { dev: 1, step: 1 }, repository: "runtime", ...over });

function screen(tickets: object[], runs: object[] = []) {
  const one: any = Object.create(Console.prototype);
  let typed = "";
  Object.assign(one, {
    detail: { issueKey: "T-9", plan: plan(tickets), ticketOffers: { cancelSubtasks: tickets.map((t: any) => t.id) }, development: { tickets: runs, requests: [] } }, requested: "T-9", requestedHost: undefined, page: "request",
    cancelSub: null, cancelSubError: "", cancelSubReason: { value: () => typed, set_value: (v: string) => { typed = v; } },
    ticketProject: () => undefined,
  });
  const cx = { notify() {} };
  const issue = { key: "T-9", status: "dev" } as any;
  const draw = () => { const found = drawing(); one.cancelSubtaskControl("T-9", undefined, issue); return found; };
  const press = (id: string) => { const hit = draw().find((d) => d.id === id); assert.ok(hit?.click, `${id} is drawn and active`); hit.click!(cx); };
  return { one, draw, press, type: (v: string) => { typed = v; } };
}

test("cancellable names what the channel counts as stacked: the later implementations and the fixes written on it", () => {
  const { one } = screen([
    sub("T-9.1", { status: "in-dev" }), sub("T-9.2"), sub("T-9.3", { repository: "other" }),
    sub("T-9.4", { kind: "fix", fixes: "T-9.1", after: ["T-9.1"] }), sub("T-9.5", { kind: "fix", fixes: "T-9.2", after: ["T-9.2"] }),
  ]);
  const stacked = Object.fromEntries(one.cancellable("T-9").map((o: any) => [o.id, o.stacked]));
  assert.deepEqual(stacked["T-9.1"], ["T-9.2", "T-9.4"]); // not T-9.5, a fix of the one above it; not T-9.3, another repository
  assert.deepEqual(stacked["T-9.2"], ["T-9.5"]);
  assert.deepEqual(stacked["T-9.4"], []); // a fix has nothing on it
});

// T-48.18: the yes of a sub-task whose fix is under way says that the fix's commits stay on the fixed branch.
test("cancellable names the fixes under way, and the confirmation says their commits stay", () => {
  const { one, draw, press, type } = screen([
    sub("T-9.1", { status: "in-dev" }), sub("T-9.4", { kind: "fix", fixes: "T-9.1", status: "in-dev" }), sub("T-9.5", { kind: "fix", fixes: "T-9.1" }),
  ]);
  const partial = Object.fromEntries(one.cancellable("T-9").map((o: any) => [o.id, o.partial]));
  assert.deepEqual(partial, { "T-9.1": ["T-9.4"], "T-9.4": ["T-9.4"], "T-9.5": [] });
  press("subtask-cancel");
  press("subtask-cancel-T-9.4");
  type("Plus utile.");
  assert.ok(draw().some((d) => d.label?.includes("restent sur la branche corrigée")));
  press("subtask-cancel-keep");
  press("subtask-cancel");
  press("subtask-cancel-T-9.5");
  assert.ok(!draw().some((d) => d.label?.includes("restent sur la branche corrigée")));
});

test("pick, give the reason, answer no: the choice is dropped and nothing is sent", () => {
  const { one, draw, press, type } = screen([sub("T-9.1", { status: "in-dev" }), sub("T-9.2")]);
  const sent: unknown[] = [];
  one.cancelSubtask = (...args: unknown[]) => sent.push(args);
  press("subtask-cancel");
  assert.equal(one.cancelSub.phase, "pick");
  press("subtask-cancel-T-9.1");
  assert.deepEqual([one.cancelSub.phase, one.cancelSub.subtask], ["reason", "T-9.1"]);
  assert.equal(draw().find((d) => d.id === "subtask-cancel-confirm")?.click, undefined); // no reason yet: the yes is not active
  type("Plus rien à changer.");
  assert.ok(draw().find((d) => d.id === "subtask-cancel-confirm")?.click);
  press("subtask-cancel-keep");
  assert.equal(one.cancelSub, null);
  assert.deepEqual(sent, []);
});

// T-55.4: a sub-task with a pull request and nothing stacked on it: the yes names the pull request and sends confirm
// (the channel refuses it without); without the yes nothing is sent.
test("a sub-task with a pull request: the yes names it and sends confirm, a no sends nothing", () => {
  const url = "https://example.test/pull/7";
  const { one, draw, press, type } = screen([sub("T-9.1", { pr: url }), sub("T-9.2", { repository: "other" })]);
  const sent: unknown[][] = [];
  one.cancelSubtask = (...args: unknown[]) => sent.push(args);
  assert.deepEqual(one.cancellable("T-9").map((o: any) => [o.id, o.stacked, o.pr]), [["T-9.1", [], url], ["T-9.2", [], null]]);
  press("subtask-cancel");
  press("subtask-cancel-T-9.1");
  type("Plus rien à changer.");
  assert.ok(draw().some((d) => d.label?.includes(url)));
  press("subtask-cancel-keep");
  assert.deepEqual(sent, []);
  press("subtask-cancel");
  press("subtask-cancel-T-9.1");
  type("Plus rien à changer.");
  press("subtask-cancel-confirm");
  assert.deepEqual(sent[0]![3], { stacked: [], pr: url }); // the yes carries what was shown; confirm follows from it
});

// T-55.1 (second round): the pull request comes from the plan the engine builds (`missionOf`), not from a run. A delivered
// sub-task sent back `ready` has no run (the engine forgets `seen` for any status but in-dev and done) and keeps its pull request.
test("a ready sub-task that keeps its pull request, as the engine builds it, is named and confirmed", async () => {
  const { missionOf } = await import("../console/engine/from-runtime.ts");
  const url = "https://example.test/pull/7";
  const row = (id: string, position: number, over: object = {}) => ({ id, ticket: "T-9", kind: "implementation", status: "ready", position, rank: "a", repository: "runtime", text: id, title: id, pr: null, branch: null, fixes: null, ...over });
  const whole: any = {
    ticket: { id: "T-9", title: "Neuf", status: "dev" }, mission: { spec: "x", split: null }, subtasks: [row("T-9.1", 1, { pr: url }), row("T-9.2", 2)],
    requests: [], comments: [], problems: [], actions: [{ verb: "ticket.cancel-subtask", params: { subtask: "T-9.1" } }, { verb: "ticket.cancel-subtask", params: { subtask: "T-9.2" } }],
  };
  const detail = missionOf(whole, "develop" as any, {}, []);
  assert.equal(detail.development?.tickets.length ?? 0, 0); // no run: the old reading could not have found the pull request
  const { one, press, type } = screen([]);
  one.detail = detail;
  assert.deepEqual(one.cancellable("T-9").map((o: any) => [o.id, o.pr]), [["T-9.1", url], ["T-9.2", null]]);
  const sent: unknown[][] = [];
  one.cancelSubtask = (...args: unknown[]) => sent.push(args);
  press("subtask-cancel");
  press("subtask-cancel-T-9.1");
  type("Replacée à la main.");
  press("subtask-cancel-confirm");
  assert.deepEqual(sent[0]!.slice(3, 4), [{ stacked: ["T-9.2"], pr: url }]);
});

// The yes confirms what was drawn: a pull request recorded between the drawing and the click sends nothing.
test("the yes sends nothing when the stack or the pull request changed since it was shown", () => {
  const { one, draw, press, type } = screen([sub("T-9.1"), sub("T-9.2")]);
  const sent: unknown[][] = [];
  one.call = undefined;
  press("subtask-cancel");
  press("subtask-cancel-T-9.1");
  type("Plus utile.");
  const yes = draw().find((d) => d.id === "subtask-cancel-confirm")!; // drawn with T-9.2 stacked, no pull request
  one.detail = { ...one.detail, plan: plan([sub("T-9.1", { pr: "https://example.test/pull/7" }), sub("T-9.2")]) };
  one.spawned = false;
  const cx = { notify() {}, spawn: () => { sent.push([]); } };
  yes.click!(cx);
  assert.deepEqual(sent, []);
  assert.match(one.cancelSubError, /a changé/);
  assert.equal(one.cancelSub.phase, "reason");
});
