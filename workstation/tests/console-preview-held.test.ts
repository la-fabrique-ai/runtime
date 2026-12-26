// Lancer main / Voir while another delivery's preview runs on the same host (spec 2026-12-14 §3): the console asks
// first (« Une preview tourne déjà (T-24). L'arrêter et lancer main ? »), a no starts nothing, a yes ends that
// terminal, waits for its process, then starts the held gesture. Another host's preview has its own locks: no question.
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
const Console = lib.default as new () => any;
const H = ((globalThis as any).__herdr ??= {}) as Record<string, unknown>;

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

// A screen with only what these tests touch: the deliveries, the held gesture, and Herdr's terminal list.
function screen(live: { address: string; state: string }[] = []) {
  const one: any = Object.create(Console.prototype);
  Object.assign(one, { deliveries: new Map(), previewHeld: null, previewStopHeld: null, previewStopError: null });
  H.terminals = () => live;
  let pending: Promise<unknown> | null = null;
  const cx = { notify() {}, spawn(fn: (cx: unknown) => unknown) { pending = Promise.resolve(fn(cx)); return pending; } };
  return { one, cx, flush: () => pending };
}

const ARGV = ["forge", "preview", "--main", "--yes", "--host", "h1"];

test("livePreviewOther: another delivery's live preview on the same host is found, another host's and one's own are not", () => {
  const { one } = screen([{ address: "a1", state: "live" }, { address: "a2", state: "live" }, { address: "a3", state: "ended" }]);
  one.deliveries.set("h1/T-24", { host: "h1", terminals: { preview: "a1" } });
  one.deliveries.set("h2/T-24", { host: "h2", terminals: { preview: "a2" } });
  one.deliveries.set("h1/T-31", { host: "h1", terminals: { preview: "a3" } });
  // Same host, another ticket: found, named by its key.
  assert.deepEqual(one.livePreviewOther("--main", "h1"), { id: "h1/T-24", label: "T-24", address: "a1" });
  // Another host: its own locks, no conflict.
  assert.equal(one.livePreviewOther("--main", "h3"), null);
  // One's own previous terminal on the same host: ended without a question, as before.
  assert.equal(one.livePreviewOther("h1/T-24", "h1"), null);
  // The same key on another host is another delivery: found.
  assert.deepEqual(one.livePreviewOther("h1/T-24", "h2"), { id: "h2/T-24", label: "T-24", address: "a2" });
  // main is named main.
  one.deliveries.set("--main", { host: "h1", terminals: { preview: "a1" } });
  assert.deepEqual(one.livePreviewOther("h1/T-24", "h1"), { id: "--main", label: "main", address: "a1" });
  // An ended terminal is not a running preview (its own screen: H.terminals is global to these tests).
  const { one: ended } = screen([{ address: "a3", state: "ended" }]);
  ended.deliveries.set("h1/T-31", { host: "h1", terminals: { preview: "a3" } });
  assert.equal(ended.livePreviewOther("--main", "h1"), null);
});

test("deliverMain while another preview runs on the host holds the gesture and starts nothing", () => {
  const { one, cx } = screen([{ address: "a1", state: "live" }]);
  one.deliveries.set("h1/T-24", { host: "h1", terminals: { preview: "a1" } });
  one.deliverMain(ARGV, "h1", cx);
  assert.deepEqual(one.previewHeld, { id: "--main", host: "h1", kind: "main", argv: ARGV });
  assert.equal(one.deliveryOf("--main").starting, undefined); // nothing started
  // Another host's preview: no question, the gesture starts (its spawn is not run here).
  const { one: two, cx: cx2 } = screen([{ address: "a1", state: "live" }]);
  two.deliveries.set("h2/T-24", { host: "h2", terminals: { preview: "a1" } });
  let spawned = false;
  two.deliverMain(ARGV, "h1", { notify() {}, spawn() { spawned = true; } });
  assert.equal(two.previewHeld, null);
  assert.equal(spawned, true);
});

test("the held question is drawn while the other preview lives, drops when it ended, and a no starts nothing", () => {
  const live = [{ address: "a1", state: "live" }];
  const { one, cx } = screen(live);
  one.deliveries.set("h1/T-24", { host: "h1", terminals: { preview: "a1" } });
  one.previewHeld = { id: "--main", host: "h1", kind: "main", argv: ARGV };
  const found = drawing();
  const bar = one.previewHeldBanner();
  assert.equal(bar.length, 1);
  const question = found.find((d) => d.label?.includes("Une preview tourne déjà (T-24). L’arrêter et lancer main ?"));
  assert.ok(question, "the question names the running preview and the held gesture");
  const no = found.find((d) => d.id === "preview-held-no");
  assert.ok(no?.click, "Non is drawn and active");
  no!.click!(cx);
  assert.equal(one.previewHeld, null); // a no starts nothing
  // The other preview ended by itself: the question drops and clears the held gesture.
  one.previewHeld = { id: "--main", host: "h1", kind: "main", argv: ARGV };
  live[0]!.state = "ended";
  drawing();
  assert.deepEqual(one.previewHeldBanner(), []);
  assert.equal(one.previewHeld, null);
});

test("a yes ends the other preview's terminal, waits for its process, then starts the held gesture", async () => {
  const { one, cx, flush } = screen([{ address: "a1", state: "live" }]);
  one.deliveries.set("h1/T-24", { host: "h1", terminals: { preview: "a1" } });
  one.previewHeld = { id: "--main", host: "h1", kind: "main", argv: ARGV };
  const ended: string[] = [];
  one.endTerminal = async (address: string) => { ended.push(address); return true; };
  let waited: string | null = null;
  one.waitTerminalEnded = async (address: string) => { waited = address; return true; };
  let started: unknown = null;
  one.deliverMain = (argv: string[], host: string, _cx: unknown, replace: boolean) => { started = { argv, host, replace }; };
  one.previewHeldYes(cx);
  await flush();
  assert.deepEqual(ended, ["a1"]);
  assert.equal(waited, "a1");
  assert.equal(one.deliveries.get("h1/T-24").terminals.preview, undefined); // the ended terminal is forgotten
  assert.deepEqual(started, { argv: ARGV, host: "h1", replace: true });
  assert.equal(one.previewHeld, null);
});

test("a yes whose previous preview will not end starts nothing and says why", async () => {
  const { one, cx, flush } = screen([{ address: "a1", state: "live" }]);
  one.deliveries.set("h1/T-24", { host: "h1", terminals: { preview: "a1" } });
  one.previewHeld = { id: "--main", host: "h1", kind: "main", argv: ARGV };
  one.endTerminal = async () => true;
  one.waitTerminalEnded = async () => false; // the process stays live past the bound
  let started = false;
  one.deliverMain = () => { started = true; };
  one.previewHeldYes(cx);
  await flush();
  assert.equal(started, false);
  assert.match(one.deliveryOf("--main").error, /ne s’est pas arrêté/);
});

test("livePreviewOn names the running preview with its window title, and skips the excepted delivery", () => {
  const { one } = screen([{ address: "a1", state: "live" }, { address: "a2", state: "live" }]);
  one.deliveries.set("h1/T-24", { host: "h1", previewTitle: "Voir · T-24 · h1", terminals: { preview: "a1" } });
  one.deliveries.set("h2/T-24", { host: "h2", terminals: { preview: "a2" } });
  assert.deepEqual(one.livePreviewOn("h1"), { id: "h1/T-24", label: "T-24", address: "a1", title: "Voir · T-24 · h1" });
  assert.equal(one.livePreviewOn("h1", "h1/T-24"), null); // one's own, excepted
  assert.equal(one.livePreviewOn("h3"), null); // another host: its own locks
  // livePreviewOther keeps the shape the question reads.
  assert.deepEqual(one.livePreviewOther("--main", "h1"), { id: "h1/T-24", label: "T-24", address: "a1" });
});

test("the project page's header chip shows the running preview and reopens its terminal", () => {
  const { one } = screen([{ address: "a1", state: "live" }]);
  one.scope = "project";
  one.hostOnScreen = () => "h1";
  one.deliveries.set("h1/T-24", { host: "h1", previewTitle: "Voir · T-24 · h1", terminals: { preview: "a1" } });
  let shown: [string, string] | null = null;
  one.showTerminal = (address: string, title: string) => { shown = [address, title]; return "w"; };
  const found = drawing();
  one.previewLiveChip();
  const chip = found.find((d) => d.id === "preview-live");
  assert.equal(chip?.label, "Aperçu en cours : T-24");
  chip!.click!({});
  assert.deepEqual(shown, ["a1", "Voir · T-24 · h1"]);
  // main is named main, and without a kept title the chip falls back to its own.
  const { one: main } = screen([{ address: "a1", state: "live" }]);
  main.scope = "project";
  main.hostOnScreen = () => "h1";
  main.deliveries.set("--main", { host: "h1", terminals: { preview: "a1" } });
  let shownMain: [string, string] | null = null;
  main.showTerminal = (address: string, title: string) => { shownMain = [address, title]; return "w"; };
  const foundMain = drawing();
  main.previewLiveChip();
  const chipMain = foundMain.find((d) => d.id === "preview-live");
  assert.equal(chipMain?.label, "Aperçu en cours : main");
  chipMain!.click!({});
  assert.deepEqual(shownMain, ["a1", "Aperçu · main"]);
  // No chip while the preview has ended, nor outside a project's page.
  const { one: ended } = screen([{ address: "a1", state: "ended" }]);
  ended.scope = "project";
  ended.hostOnScreen = () => "h1";
  ended.deliveries.set("h1/T-24", { host: "h1", terminals: { preview: "a1" } });
  assert.equal(ended.previewLiveChip(), undefined);
  const { one: everywhere } = screen([{ address: "a1", state: "live" }]);
  everywhere.scope = "all";
  everywhere.hostOnScreen = () => "h1";
  everywhere.deliveries.set("h1/T-24", { host: "h1", terminals: { preview: "a1" } });
  assert.equal(everywhere.previewLiveChip(), undefined);
});

test("the chip's Arrêter asks first, and a no stops nothing", () => {
  const { one, cx } = screen([{ address: "a1", state: "live" }]);
  one.scope = "project";
  one.hostOnScreen = () => "h1";
  one.deliveries.set("h1/T-24", { host: "h1", previewTitle: "Voir · T-24 · h1", terminals: { preview: "a1" } });
  let ended: string[] = [];
  one.endTerminal = async (address: string) => { ended.push(address); return true; };
  const found = drawing();
  one.previewLiveChip();
  const stop = found.find((d) => d.id === "preview-stop");
  assert.equal(stop?.label, "Arrêter");
  stop!.click!(cx);
  assert.deepEqual(one.previewStopHeld, { id: "h1/T-24", host: "h1", address: "a1", label: "T-24" });
  // The question banner names the preview; a no ends nothing.
  const asked = drawing();
  const banner = one.previewHeldBanner();
  assert.equal(banner.length, 1);
  assert.ok(asked.find((d) => d.label === "Arrêter l’aperçu de T-24 ?"), "the question names the running preview");
  const no = asked.find((d) => d.id === "preview-stop-no");
  no!.click!(cx);
  assert.equal(one.previewStopHeld, null);
  assert.deepEqual(ended, []); // nothing was ended
});

test("a yes to the stop ends the preview's terminal, waits for its process, and forgets it", async () => {
  const { one, cx, flush } = screen([{ address: "a1", state: "live" }]);
  one.scope = "project";
  one.hostOnScreen = () => "h1";
  one.deliveries.set("h1/T-24", { host: "h1", previewTitle: "Voir · T-24 · h1", terminals: { preview: "a1" } });
  const ended: string[] = [];
  one.endTerminal = async (address: string) => { ended.push(address); return true; };
  let waited: string | null = null;
  one.waitTerminalEnded = async (address: string) => { waited = address; return true; };
  one.previewStopHeld = { id: "h1/T-24", host: "h1", address: "a1", label: "T-24" };
  one.previewStopYes(cx);
  await flush();
  assert.deepEqual(ended, ["a1"]);
  assert.equal(waited, "a1");
  const delivery = one.deliveries.get("h1/T-24");
  assert.equal(delivery.terminals.preview, undefined); // forgotten
  assert.equal(delivery.previewTitle, undefined);
  assert.equal(one.previewStopError, null);
  assert.equal(one.previewLiveChip(), undefined); // the chip is gone
});

test("the stop question drops when the preview ended by itself", () => {
  const live = [{ address: "a1", state: "live" }];
  const { one } = screen(live);
  one.deliveries.set("h1/T-24", { host: "h1", terminals: { preview: "a1" } });
  one.previewStopHeld = { id: "h1/T-24", host: "h1", address: "a1", label: "T-24" };
  live[0]!.state = "ended";
  drawing();
  assert.deepEqual(one.previewHeldBanner(), []);
  assert.equal(one.previewStopHeld, null);
});

test("a stop that will not end says so, keeps the preview, and the chip stays", async () => {
  const { one, cx, flush } = screen([{ address: "a1", state: "live" }]);
  one.scope = "project";
  one.hostOnScreen = () => "h1";
  one.deliveries.set("h1/T-24", { host: "h1", terminals: { preview: "a1" } });
  one.endTerminal = async () => true;
  one.waitTerminalEnded = async () => false; // the process stays live past the bound
  one.previewStopHeld = { id: "h1/T-24", host: "h1", address: "a1", label: "T-24" };
  one.previewStopYes(cx);
  await flush();
  assert.match(one.previewStopError?.text ?? "", /ne s’est pas arrêté/);
  assert.equal(one.deliveries.get("h1/T-24").terminals.preview, "a1"); // kept
  const found = drawing();
  const banner = one.previewHeldBanner();
  assert.equal(banner.length, 1);
  assert.ok(found.find((d) => d.label?.includes("ne s’est pas arrêté")), "the failure is shown");
  one.previewLiveChip();
  assert.ok(found.find((d) => d.id === "preview-live"), "the chip stays while the preview lives");
});
