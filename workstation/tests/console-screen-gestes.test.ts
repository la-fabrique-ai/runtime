// Exploration of the Console's write path: thousands of gesture sequences, drawn at random from a fixed seed, played on
// the real Console class (its drawings, its clicks, its fields, its shared store), with an in-memory engine whose
// replies vary (success, clear refusal, outcome_unknown with or without effect, slowness; a reading is the photograph of
// the moment it is asked; Pilot's readings sometimes name no conversation or keep only the last messages). The installed
// layout is simulated: the screen's `layout.set` / `layout.select` replace, remove and show copies, `console.sync` is
// consumed by the page's `nextCommand`, and the other copies are sometimes drawn again only after the next gesture.
// After each gesture the three invariants of the write path are checked against a small model of what the operator SAW
// and typed:
//   1. target: each write carries the target DRAWN for the control actioned (read from the drawing, never the copy's
//      state), and the text of that field; a control drawn active that does nothing, with nothing said, is a violation;
//   2. uniqueness: a text goes once to a target until a distinct gesture (a resend after a refusal, « reprendre la main »
//      after an unknown result, which frees only the target it is drawn for, the text typed again, a new choice), and
//      never two writes on their way to one target;
//   3. conservation: every text TYPED (not what the field holds after the handler) stays visible or within reach FOR ITS
//      TARGET (its key in the store, the ledger's entry for that target, a field drawn for it, or a send of that very
//      text after its last keystroke); never by likeness with an older send or another owner's text.
// On failure: the seed, the minimal sequence found, and the broken invariant.
// CONSOLE_GESTES=<sequences> lengthens the run (default 100; CI runs 1500 on main), CONSOLE_GESTES_SEED=<n> starts from another seed, CONSOLE_GESTES_REJOUER
// replays a sequence (and fails on a violation), CONSOLE_GESTES_MUTATION=<name> injects a control defect in memory.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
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

const screen = new URL("../console/screen/main.ts", import.meta.url).href;
const lib = await import(screen) as Record<string, any>;
lib.useOneShotEngine(); // these tests play their own engine, one action per call
const Console = lib.default as new () => any;
const H = ((globalThis as any).__herdr ??= {}) as Record<string, unknown>;

// ---- control mutations: defects injected in memory that the default campaign must catch ------------------------------
// CONSOLE_GESTES_MUTATION=vide|abandon-tous|clic-perdu|efface-abandon
const MUTATIONS: Record<string, (proto: any) => void> = {
  // The field's handler empties the field at each keystroke and keeps nothing.
  vide: (proto) => { proto.watch = function (_field: string, input: any) { input.on("change", (_event: unknown, cx: any) => { input.set_value?.(""); cx.notify(); }); }; },
  // « Reprendre la main » lifts every unsettled write of the same kind, whatever its target.
  "abandon-tous": (proto) => {
    const original = proto.abandonWrite;
    proto.abandonWrite = function (key: string | null, attempt: string) {
      const ledger = (H.shared as (key: string) => any)("console.writes");
      const kind = key ? ledger?.writes?.[key]?.kind : undefined;
      for (const [other, entry] of Object.entries((ledger?.writes ?? {}) as Record<string, any>)) if (other !== key && entry.kind === kind) original.call(this, other, entry.attempt);
      return original.call(this, key, attempt);
    };
  },
  // The answer's arrow, drawn active, sends nothing.
  "clic-perdu": (proto) => { const original = proto.send; proto.send = function (action: string, ...rest: unknown[]) { if (action === "requests.answer") return; return original.call(this, action, ...rest); }; },
  // « Reprendre la main » forgets the text it should bring back.
  "efface-abandon": (proto) => {
    const original = proto.abandonWrite;
    proto.abandonWrite = function (key: string | null, attempt: string) {
      original.call(this, key, attempt);
      (H.setShared as (key: string, value: unknown) => void)("console.typed", {});
      for (const input of Object.values(this.inputs ?? {}) as any[]) input?.set_value?.("");
    };
  },
};
const MUTATION = process.env.CONSOLE_GESTES_MUTATION;
if (MUTATION) {
  if (!MUTATIONS[MUTATION]) throw new Error(`mutation inconnue : ${MUTATION}`);
  MUTATIONS[MUTATION]!((lib.default as any).prototype);
}
const norm = (text: string) => text.trim();
/** The copy a piece of code runs for, kept across its awaits. */
const copy = new AsyncLocalStorage<{ props: Record<string, unknown> }>();

// ---- a seeded generator -------------------------------------------------------------------------------------------
function rng(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!, chance: (p: number) => next() < p };
}

// ---- drawings -----------------------------------------------------------------------------------------------------
interface Drawn { id?: string; texts: string[]; kids: Drawn[]; click?: (event: unknown, cx: unknown) => unknown }
let drawingInputs: Set<unknown> | null = null;
function element(text?: string): any {
  const node: Drawn = { texts: text === undefined ? [] : [text], kids: [] };
  const add = (child: any) => {
    if (typeof child === "string" || typeof child === "number") node.texts.push(String(child));
    else if (child?.__node) node.kids.push(child.__node);
  };
  const proxy: any = new Proxy({}, {
    get(_target, prop) {
      if (prop === "__node") return node;
      if (typeof prop === "symbol" || prop === "then") return undefined;
      if (prop === "id") return (id: string) => { node.id = id; return proxy; };
      if (prop === "child") return (child: unknown) => { add(child); return proxy; };
      if (prop === "children") return (children: unknown[]) => { for (const child of children ?? []) add(child); return proxy; };
      if (prop === "when") return (condition: unknown, then: (el: unknown) => unknown) => (condition ? then(proxy) : proxy);
      if (prop === "on_click") return (handler: Drawn["click"]) => { node.click = handler; return proxy; };
      return () => proxy;
    },
  });
  return proxy;
}
function clickable(node: Drawn, out: string[] = []): string[] {
  if (node.id && node.click) out.push(node.id);
  for (const kid of node.kids) clickable(kid, out);
  return out;
}
function find(node: Drawn | undefined, id: string): Drawn | undefined {
  if (!node) return undefined;
  if (node.id === id) return node;
  for (const kid of node.kids) {
    const found = find(kid, id);
    if (found) return found;
  }
  return undefined;
}
/** The texts of a drawing in reading order (a node's own texts, then its children's). */
function textsOf(node: Drawn | undefined, out: string[] = []): string[] {
  if (!node) return out;
  out.push(...node.texts);
  for (const kid of node.kids) textsOf(kid, out);
  return out;
}
/** The request the drawing's panel shows, read from its text (the heading « DEMANDE … », then the request's words). */
function requestDrawn(tree: Drawn | undefined): string | undefined {
  const texts = textsOf(tree);
  const start = texts.findIndex((text) => /^DEMANDE /.test(text));
  if (start < 0) return undefined;
  const end = texts.indexOf("LES DEMANDES DES AGENTS", start);
  const panel = texts.slice(start, end < 0 ? start + 30 : end);
  return panel.includes("Quel jour ?") ? "4" : panel.includes("Quelle heure ?") ? "5" : undefined;
}
/** The ids of the nodes that hold the node `id`, outermost first. */
function holders(node: Drawn | undefined, id: string, path: string[] = []): string[] | undefined {
  if (!node) return undefined;
  if (node.id === id) return path;
  for (const kid of node.kids) {
    const found = holders(kid, id, node.id ? [...path, node.id] : path);
    if (found) return found;
  }
  return undefined;
}
function field(value = "") {
  let text = value;
  // Only the change handlers: a keystroke is not Enter.
  const handlers: ((event: unknown, cx: unknown) => void)[] = [];
  return {
    value: () => text,
    set_value: (next: string) => { text = next; },
    on: (event: string, handler: (event: unknown, cx: unknown) => void) => { if (event === "change") handlers.push(handler); },
    type: (next: string, cx: unknown) => { text = next; for (const handler of handlers) handler({}, cx); },
  };
}
async function flush() {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve));
}

// ---- the world: two hosts, homonym tickets, two requests, Pilot's conversations ------------------------------------
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
interface HostWorld { conv: string; messages: { who: string; at: string; text: string }[]; accepts: boolean; answers: Record<string, string>; t1: boolean; problem: boolean; clock: number }
type Gesture =
  | { kind: "type"; view: number; field: string; text: string }
  | { kind: "click"; view: number; id: string; pick: number }
  | { kind: "draw"; view: number }
  | { kind: "poll"; view: number }
  | { kind: "engine"; at: number }
  | { kind: "world"; host: "a" | "b"; what: "block" | "busy" }
  | { kind: "again"; view: number }
  | { kind: "second"; host: string }
  | { kind: "window"; host: "a" | "b" };
/** `stale`: Herdr has not drawn the copies again yet when the next gesture comes (it redraws after a setShared, later). */
type Played = Gesture & { stale?: true };

interface Send { kind: string; host: string; object: string; text: string; issued: number; result: "pending" | "arrived" | "refused" | "unknown"; abandoned?: boolean; delivered?: boolean; resolvedAt?: number; deliveredAt?: number; details?: string[] }
interface Intent { kind: string; host: string; object: string; text: string; fields: Record<string, unknown>; view: number; gesture: number; lasting: boolean }

/** One sequence: its gestures drawn from `seed` (or replayed from `script`), checked after each. */
async function play(seed: number, length: number, script?: Played[]): Promise<{ gestures: Played[]; failure?: string }> {
  const R = rng(seed);
  const E = rng(seed ^ 0x9e3779b9);
  const store = new Map<string, unknown>();
  const world: Record<"a" | "b", HostWorld> = {
    a: { conv: UUID(1), messages: [{ who: "pilot", at: "t0", text: "Bonjour, je suis le Pilote de A." }], accepts: true, answers: {}, t1: false, problem: true, clock: 1 },
    b: { conv: UUID(2), messages: [{ who: "pilot", at: "t0", text: "Bonjour, je suis le Pilote de B." }], accepts: true, answers: {}, t1: false, problem: false, clock: 1 },
  };
  let uuids = 2;
  const pending: { resolve: () => void }[] = [];
  const sends: Send[] = [];
  const intents: Intent[] = [];
  const keystrokes = new Map<string, number>();
  const latest = new Map<string, string>(); // model owner → last text typed for it
  const retryEscape = new Map<string, number>();
  /** The gesture at which the operator chose again (a folder picked, a fresh opening asked to confirm): a distinct gesture. */
  const chosenAgain = new Map<string, number>();
  /** The engine's answers in the order it gives them: a reading answered after a retry's answer can see its effect. */
  let events = 0;
  const errors: string[] = [];
  const trace = process.env.CONSOLE_GESTES_REJOUER !== undefined && script !== undefined;
  const multiple = process.env.CONSOLE_GESTES_VUES === "multiples";
  let gesture = 0;
  let failure: string | undefined;
  const fail = (why: string) => { failure ??= `geste ${gesture} : ${why}`; };

  // ---- the engine -------------------------------------------------------------------------------------------------
  const issue = (host: "a" | "b", key: string) => key === "T-1"
    ? { key: "T-1", host, title: "Un", status: "todo", description: "La demande.", ...(world[host].t1 ? { missionStage: "prepare" } : {}) }
    : { key: "FG-729", host, title: "Agenda", status: "dev", description: "", missionStage: "develop" };
  const requests = (host: "a" | "b") => ["4", "5"].map((id) => ({ id, from: "dev", ticketId: "2", text: id === "4" ? "Quel jour ?" : "Quelle heure ?", context: "",
    choices: id === "4" ? ["mardi", "jeudi"] : ["9 h"], ...(world[host].answers[id] !== undefined ? { answer: world[host].answers[id] } : {}) }));
  const mission = (host: "a" | "b", key = "FG-729") => key === "T-1"
    ? { issueKey: "T-1", host, title: "Un", stage: "prepare", questions: [], details: [] }
    : { issueKey: "FG-729", host, title: "Agenda", stage: "develop", questions: [], details: [],
      plan: { tickets: [{ id: "2", key: "FG-729.2", title: "Agenda", status: "in-dev", kind: "implementation", after: [], covers: [], change: "", how: "", minutes: 0, sensitive: false }], launched: true },
      development: { tickets: [], requests: requests(host) }, ...(world[host].problem ? { problems: [{ ticket: "FG-729", subtask: null, text: "Conflit de branche", retryAt: null }] } : {}) };
  const hostOf = (payload: any): "a" | "b" => (payload.host === "b" ? "b" : "a");
  const refusal = (code: string, message: string) => ({ error: { code, message } });
  const UNKNOWN = { error: { code: "outcome_unknown", message: "Forge n’a pas confirmé." } };
  const objectOf = (action: string, payload: any) => action === "pilot.send" ? `pilot:${payload.conversation ?? "?"}`
    : action === "requests.answer" ? `${payload.issueKey}#request:${payload.requestId}`
    : action === "missions.create" ? `${payload.issueKey}${payload.fresh ? "!fresh" : ""}`
    : action === "briefs.push" ? `${payload.folder}|${payload.name ?? ""}` : payload.issueKey;
  const kindOf: Record<string, string> = { "pilot.send": "message", "requests.answer": "answer", "missions.create": "opening", "briefs.push": "brief", "tickets.retry": "retry" };
  const textOf = (action: string, payload: any) => action === "pilot.send" || action === "requests.answer" ? payload.text : action === "missions.create" ? payload.issueKey
    : action === "briefs.push" ? `${payload.folder}|${payload.name ?? ""}` : payload.issueKey;

  /** A reading that shows an unknown write carried out is a proof the screen may use: that write is arrived. */
  const prove = (action: string, payload: any, reply: any, askedAt: number) => {
    if (!reply?.data) return;
    const host = hostOf(payload);
    for (const send of sends) {
      // Opening a ticket is done once its mission shows, whichever write made it (an earlier new conversation, say).
      if (send.result === "unknown" && send.host === host && action === "issues.show" && send.kind === "opening" && send.object === payload.key && reply.data.missionStage) { send.result = "arrived"; continue; }
      // Only a write carried out before the reading was asked: the reading's photograph is of that moment.
      if (send.result !== "unknown" || send.host !== host || !send.delivered || (send.deliveredAt ?? Infinity) > askedAt) continue;
      if (action === "pilot.messages" && send.kind === "message" && reply.data.conversation && send.object === `pilot:${reply.data.conversation}`
        && reply.data.messages.some((one: { who: string; text: string }) => one.who === "human" && norm(one.text) === norm(send.text))) send.result = "arrived";
      if (action === "missions.show" && payload.issueKey === "FG-729" && send.kind === "answer" && send.delivered) send.result = "arrived";
      if (action === "missions.show" && payload.issueKey === "FG-729" && send.kind === "retry" && !reply.data.problems) send.result = "arrived";
      if (action === "issues.show" && send.kind === "opening" && send.object === payload.key && reply.data.missionStage) send.result = "arrived";
    }
  };

  /** What a write does when forge carries it out. */
  const effect = (action: string, payload: any): unknown => {
    const host = hostOf(payload);
    const w = world[host];
    if (action === "pilot.send") {
      if (payload.conversation !== undefined && payload.conversation !== w.conv) return refusal("pilot_conversation_changed", "Une autre conversation.");
      w.messages.push({ who: "human", at: `t${++w.clock}`, text: payload.text });
      return { data: null };
    }
    if (action === "requests.answer") {
      if (w.answers[payload.requestId] !== undefined) return refusal("failed", "Cette demande a déjà une réponse.");
      w.answers[payload.requestId] = payload.text;
      return { data: mission(host) };
    }
    if (action === "missions.create") {
      if (payload.fresh) { w.conv = UUID(++uuids); w.messages = []; }
      if (payload.issueKey === "T-1") w.t1 = true;
      return { data: { issueKey: payload.issueKey, host, title: payload.issueKey === "T-1" ? "Un" : "Agenda", stage: payload.issueKey === "T-1" ? "prepare" : "develop" } };
    }
    if (action === "briefs.push") {
      if (!payload.name && /\s/.test(payload.folder)) return refusal("invalid_brief_set_name", "Nom de jeu invalide.");
      return { data: { host, set: payload.name ?? payload.folder.split("/").at(-1).toLowerCase() } };
    }
    if (action === "tickets.retry") { w.problem = false; return { data: null }; }
    return refusal("failed", "?");
  };
  const read = (action: string, payload: any): unknown => {
    const host = hostOf(payload);
    const w = world[host];
    if (action === "projects.list") return { data: [{ host: "a", name: "A", reachable: true }, { host: "b", name: "B", reachable: true }] };
    if (action === "issues.list") return { data: [issue(host, "T-1"), issue(host, "FG-729")] };
    if (action === "missions.list") return { data: [{ issueKey: "FG-729", host, title: "Agenda", stage: "develop" }, ...(w.t1 ? [{ issueKey: "T-1", host, title: "Un", stage: "prepare" }] : [])] };
    if (action === "issues.show") return { data: issue(host, payload.key) };
    if (action === "missions.show") return payload.issueKey === "T-1" && !w.t1 ? refusal("failed", "Pas de mission.") : { data: mission(host, payload.issueKey) };
    if (action === "pilot.messages") {
      // Pilot's reading sometimes names no conversation, sometimes keeps only the last messages.
      const nameless = E.chance(0.06);
      const truncated = E.chance(0.1);
      return { data: { host, session: "idle", ...(nameless ? {} : { conversation: w.conv }), accepts: w.accepts, truncated, messages: truncated ? w.messages.slice(-1) : [...w.messages] } };
    }
    if (action === "briefs.list") return { data: { host, set: payload.set, files: [] } };
    return refusal("failed", "?");
  };
  const engine = (action: string, payload: any): Promise<unknown> | unknown => {
    // A reading this exploration does not model (a project's launch list, read once its host is known) is refused at
    // once, without a draw: it must not move the chances of the gestures explored.
    if (action === "launch.read" || action === "agents.read") return refusal("failed", "?");
    const kind = kindOf[action];
    const askedAt = ++events; // a reading counts from the moment it was asked: one asked before a retry's answer proves nothing about it
    // A reading is the photograph of the moment it is ASKED, even when its answer comes later.
    const photo = kind ? undefined : action === "missions.show" && E.chance(0.05) ? refusal("failed", "Hôte injoignable.") : structuredClone(read(action, payload));
    const answer = (): unknown => {
      if (!kind) {
        const reply = photo as any;
        if ("error" in reply) return reply;
        prove(action, payload, reply, askedAt);
        if (action === "missions.show" && "data" in (reply as object) && (reply as any).data.problems) retryEscape.set(`${hostOf(payload)}|${payload.issueKey}`, Math.max(askedAt, retryEscape.get(`${hostOf(payload)}|${payload.issueKey}`) ?? -1));
        return reply;
      }
      const roll = E.next();
      const send = sends.findLast((one) => one.kind === kind && one.result === "pending" && one.host === hostOf(payload) && one.object === objectOf(action, payload));
      const settle = (result: Send["result"], delivered: boolean) => { if (send) { send.result = result; send.delivered = delivered; send.resolvedAt = ++events; if (delivered) send.deliveredAt = send.resolvedAt; } };
      if (roll < 0.55) {
        const reply = effect(action, payload) as any;
        settle("error" in reply ? "refused" : "arrived", !("error" in reply));
        return reply;
      }
      if (roll < 0.72) {
        settle("refused", false);
        if (action === "pilot.send") return E.pick([refusal("pilot_busy", "Le Pilote est occupé."), refusal("pilot_send_timeout", "Délai dépassé."), refusal("pilot_lock_error", "Verrou."), refusal("pilot_message_markup", "Écrivez x < y avec des espaces.")]);
        return refusal("failed", "Refusé par forge.");
      }
      if (roll < 0.86) {
        const reply = effect(action, payload) as any;
        settle("error" in reply ? "refused" : "unknown", !("error" in reply));
        return "error" in reply ? reply : UNKNOWN;
      }
      settle("unknown", false);
      return UNKNOWN;
    };
    const told = () => { const reply = answer(); if (trace) console.log(`    → ${action} ${(reply as any)?.data?.problems ? "[bloqué] " : ""}${JSON.stringify(reply).slice(0, 160)}`); return reply; };
    if (E.chance(kind ? 0.25 : 0.12)) return new Promise((resolve) => pending.push({ resolve: () => resolve(told()) }));
    return told();
  };

  // ---- the checks at each write the engine receives (invariants 1 and 2) --------------------------------------------
  const onWrite = (action: string, payload: any) => {
    const kind = kindOf[action]!;
    const host = typeof payload.host === "string" ? payload.host : "";
    const object = objectOf(action, payload);
    const text = textOf(action, payload);
    // 1. A write matches an intent the operator expressed through a control drawn for that very target and text.
    const at = intents.findIndex((one) => one.kind === kind && one.host === host && one.object === object && one.text === text
      && Object.entries(one.fields).every(([name, value]) => JSON.stringify(payload[name]) === JSON.stringify(value)));
    if (at < 0) {
      const wanted = intents.filter((one) => one.kind === kind).map((one) => `${one.host}/${one.object} « ${one.text} »`).join(", ") || "aucune";
      fail(`invariant 1 (cible) : ${action} ${JSON.stringify(payload)} ne correspond à aucun contrôle actionné (intentions : ${wanted})`);
    } else intents.splice(at, 1);
    // 2. Never two writes on their way to one target; a text arrived is not sent again without a distinct gesture.
    const target = sends.filter((one) => one.kind === kind && one.host === host && (kind === "brief" ? one.object.split("|")[0] === object.split("|")[0] : kind === "opening" ? one.object.replace("!fresh", "") === object.replace("!fresh", "") : one.object === object));
    const inFlight = target.find((one) => one.result === "pending" || (one.result === "unknown" && !one.abandoned));
    if (inFlight) fail(`invariant 2 (unicité) : ${action} vers ${host}/${object} alors qu’une écriture y est ${inFlight.result === "pending" ? "en route" : "au sort inconnu"} (« ${inFlight.text} », geste ${inFlight.issued})`);
    const owner = kind === "message" ? `m|${host}|${payload.conversation}` : kind === "answer" ? `a|${host}|${payload.issueKey}|${payload.requestId}` : "";
    // An unknown result the operator took back (« reprendre la main ») frees the target, as the invariant allows.
    const chosen = kind === "brief" ? chosenAgain.get(`brief|${host}`) ?? -1 : kind === "opening" && object.endsWith("!fresh") ? chosenAgain.get(`fresh|${host}|${payload.issueKey}`) ?? -1 : -1;
    // A new conversation (`fresh`) is another operation than opening the ticket: only an earlier new conversation repeats it.
    const twice = target.find((one) => norm(one.text) === norm(text) && one.result === "arrived" && !one.abandoned && !(chosen > one.issued) && (kind !== "opening" || one.object === object)
      && !(owner && Math.max(keystrokes.get(owner) ?? -1, kind === "message" ? Math.max(keystrokes.get(`m|${host}|?`) ?? -1, keystrokes.get("m||?") ?? -1) : -1) > one.issued)
      && !(kind === "retry" && (retryEscape.get(`${host}|${payload.issueKey}`) ?? -1) > (one.resolvedAt ?? one.issued)));
    if (twice && trace) console.log("    sends", JSON.stringify(target), "escape", retryEscape.get(`${host}|${payload.issueKey}`), "events", events);
    if (twice) fail(`invariant 2 (unicité) : ${action} renvoie « ${text} » vers ${host}/${object}, déjà arrivé (geste ${twice.issued})`);
    sends.push({ kind, host, object, text, issued: gesture, result: "pending", ...(Array.isArray(payload.details) ? { details: payload.details } : {}) });
  };

  // ---- Herdr App ----------------------------------------------------------------------------------------------------
  let picked: string | null = null;
  const waiters: ((command: string) => void)[] = [];
  let notices = 0;
  let relayout = false;
  const chatHost = R.pick(["a", "a", ""]);
  let shown: any = lib.consoleLayout("/e/engine.sh", chatHost === "b" ? "b-control/agent" : "a-control/agent", R.chance(0.5) ? "pilot" : "console", "chat", false, chatHost);
  const setActive = (tree: any, child: string) => { if (tree?.id === "console-page") tree.active = child; for (const one of tree?.children ?? []) setActive(one, child); };
  const activeChild = (tree: any): string | undefined => tree?.id === "console-page" ? tree.active : (tree?.children ?? []).map(activeChild).find(Boolean);
  const blocks = (tree: any, out: Record<string, unknown>[] = []) => { if (tree?.content?.mod === "console") out.push(tree.content.props); for (const one of tree?.children ?? []) blocks(one, out); return out; };
  let overlay: Record<string, unknown> | null = null;
  let closed = false;
  const sent = new Map<string, string>();
  Object.assign(H, {
    // The payload reaches the engine through a file, never the arguments (see tests/console-engine.test.ts).
    appHome: () => "/app",
    writeTextFile: async (path: string, text: string) => { sent.set(path, text); return null; },
    exec: async (command: string, args: string[]) => {
      if (command !== "sh") return { code: 0, stdout: "", stderr: "" };
      const action = args[1]!;
      if (!args[2]!.startsWith("@")) throw new Error("the payload was put on the command line");
      const payload = JSON.parse(sent.get(args[2]!.slice(1))!);
      if (trace) console.log(`    ${action} ${JSON.stringify(payload)}`);
      if (kindOf[action]) onWrite(action, payload);
      return { stdout: JSON.stringify(await engine(action, payload)) };
    },
    hc: async () => ({}),
    shared: (key: string) => store.get(key),
    setShared: (key: string, value: unknown) => { store.set(key, structuredClone(value)); return null; },
    // Each copy reads its own props, also after an await (Herdr gives each mod its own): the copy whose gesture started it.
    props: () => (copy.getStore() ?? current).props,
    // The layout Herdr shows, set by the screen (`layout.set`, `layout.select`) and applied after the gesture (`settleLayout`).
    layout: () => shown,
    terminals: () => [{ address: "a-control/agent", name: "agent", state: "live" }, { address: "b-control/agent", name: "agent", state: "live" }],
    notify: () => { notices++; return null; },
    run: (name: string, args: any) => {
      // The side menu's command, consumed for real: every copy waiting on `nextCommand` takes it.
      if (name === "console.sync") for (const waiting of waiters.splice(0)) waiting("sync");
      if (name === "layout.set") { shown = structuredClone(args.layout); relayout = true; }
      if (name === "layout.select" && args.stack === "console-page") { setActive(shown, args.child); relayout = true; }
      return null;
    },
    nextCommand: () => new Promise((resolve) => waiters.push(resolve)),
    openOverlay: (spec: { props: Record<string, unknown> }) => { overlay = spec.props; return null; },
    closeOverlay: () => { closed = true; return null; },
    pickFolder: async () => picked,
    div: () => element(), v_flex: () => element(), h_flex: () => element(), svg: () => element(),
    markdown: (_id: string, text: string) => element(text),
    input: (input: { value(): string }) => { drawingInputs?.add(input); return element(input.value()); },
  });
  const cx = { notify() {}, stop_propagation() {}, spawn(fn: (cx: unknown) => unknown) { const out = fn(cx) as any; out?.catch?.((error: Error) => errors.push(String(error?.stack ?? error))); return out; } };

  interface View { one: any; kind: "page" | "nav" | "chat" | "menu" | "head" | "tabs"; props: Record<string, unknown>; tree?: Drawn; ctx?: any; inputs: Set<string>; origin: Record<string, string>; seen: Record<string, string>; opener?: string; gone?: boolean }
  const views: View[] = [];
  const live = () => views.filter((view) => !view.gone);
  /** What the operator can act on: the page, or Pilot's page, as the stack shows; the side menu, the tabs, the menu. */
  const visible = () => multiple ? live() : live().filter((view) => (view.kind === "page" ? activeChild(shown) !== "console-pilot" : view.kind === "chat" || view.kind === "head" ? activeChild(shown) === "console-pilot" : true));
  let current: { props: Record<string, unknown> } = { props: { engine: "/e/engine.sh" } };
  const act = <T>(view: View, gesture: () => T): T => { current = view.one; return copy.run(view.one, gesture); };
  const make = (kind: View["kind"], props: Record<string, unknown>, opener?: string): View => {
    const one = new Console();
    one.part = props.part;
    one.inputs = { pilot: field(), request: field(), answer: field(), again: field(), reply: field() };
    one.props = { engine: "/e/engine.sh", ...props };
    current = one;
    for (const [name, input] of Object.entries(one.inputs)) one.watch?.(name, input);
    if (kind === "menu") {
      one.briefName = field();
      one.briefName.on("change", () => {});
      one.watch?.("brief", one.briefName);
    }
    const view: View = { one, kind, props: one.props, inputs: new Set(), origin: {}, seen: {}, ...(opener !== undefined ? { opener } : {}) };
    views.push(view);
    return view;
  };
  const inputName = (view: View, input: unknown) => input === view.one.briefName ? "brief" : Object.entries(view.one.inputs).find(([, one]) => one === input)?.[0];
  const valueOf = (view: View, name: string): string => name === "brief" ? view.one.briefName?.value() ?? "" : view.one.inputs[name]?.value() ?? "";

  /** What the operator sees in a view now: its drawing, and the target each of its controls is drawn for. */
  const draw = (view: View) => {
    drawingInputs = new Set();
    const tree = act(view, () => view.one.render()).__node as Drawn;
    view.inputs = new Set([...drawingInputs].map((input) => inputName(view, input)).filter((one): one is string => one !== undefined));
    drawingInputs = null;
    view.tree = tree;
    const one = view.one;
    if (view.kind === "page") {
      // The page's fields follow what it shows: another request or ticket drawn, their texts are that one's (`clear`).
      const before = { reply: drawnOwner(view, "reply"), request: drawnOwner(view, "request") };
      const detail = one.detail && one.detail.issueKey === one.requested && (one.detail.host ?? "") === (one.requestedHost ?? "") ? one.detail : null;
      // The request the panel shows, as the operator reads it (never the copy's internal choice).
      const drawnId = one.page === "request" ? requestDrawn(tree) : undefined;
      const shown = drawnId ? detail?.development?.requests.find((request: any) => request.id === drawnId) : undefined;
      view.ctx = { here: one.here(), host: one.requestedHost ?? "", key: one.requested, page: one.page, request: shown ? { ...shown } : undefined, problem: !!detail?.problems?.length };
      for (const name of ["reply", "request"] as const) if (drawnOwner(view, name) !== before[name]) delete view.origin[name];
    } else if (view.kind === "chat") {
      // `read`: drawn from a reading (one that may name no conversation: the chat then shows none, « none »).
      view.ctx = { host: one.pilotTalk?.host ?? (view.props.host as string) ?? "", conversation: one.pilotTalk?.conversation ?? null, read: !!one.pilotTalk,
        // The host this drawing shows, which its « + » opens a menu for.
        plus: (view.props.host as string) || one.pilotTalk?.host || (store.get("console.state") as { pilotHost?: string } | undefined)?.pilotHost || "" };
    } else if (view.kind === "menu") {
      view.ctx = { host: view.opener ?? "", confirm: one.confirmFresh, folder: one.brief?.folder };
    } else view.ctx = {};
  };
  /** The model's owner of what a field of a view is typed for, as the view's last drawing shows it. */
  const drawnOwner = (view: View, name: string): string | undefined => {
    const ctx = view.ctx ?? {};
    if (view.kind === "chat" && name === "pilot") {
      // Nothing drawn yet: the conversation its own reading brought (the screen draws it at once).
      const talk = view.one.pilotTalk;
      if (ctx.read && !ctx.conversation) return `m|${ctx.host}|none`;
      if (!ctx.conversation && talk?.conversation && (!ctx.host || talk.host === ctx.host)) return `m|${talk.host}|${talk.conversation}`;
      return ctx.conversation ? `m|${ctx.host}|${ctx.conversation}` : `m|${ctx.host}|?`;
    }
    if (view.kind === "page" && name === "reply" && ctx.request) return `a|${ctx.host}|${ctx.key}|${ctx.request.id}`;
    if (view.kind === "page" && name === "request") return `p|${ctx.host}|${ctx.key}`;
    if (view.kind === "menu" && name === "brief") return `b|${ctx.host}|${ctx.folder}`;
    return undefined;
  };

  const intend = (view: View, kind: string, host: string, object: string, text: string, fields: Record<string, unknown>, lasting = false) =>
    intents.push({ kind, host, object, text, fields, view: views.indexOf(view), gesture, lasting });

  /** The intent of a click, from the drawing clicked and the live state at the click. */
  const intentOf = (view: View, id: string, pick: number) => {
    const ctx = view.ctx ?? {};
    const one = view.one;
    for (const name of ["pilot", "reply"]) refreshOrigin(view, name);
    if (view.kind === "chat" && id === "pilot-send") {
      const text = norm(valueOf(view, "pilot"));
      const origin = view.origin.pilot;
      const live = one.pilotTalk?.conversation ?? null;
      if (trace) console.log("    intent?", JSON.stringify({ text, origin, ctx, live, latest: [...latest] }));
      void live;
      if (text && ctx.conversation && (!origin || origin === `m|${ctx.host}|${ctx.conversation}` || origin.endsWith("|?")))
        intend(view, "message", ctx.host, `pilot:${ctx.conversation}`, text, { conversation: ctx.conversation }, true);
    }
    if (view.kind === "page" && ctx.page === "request" && ctx.request) {
      const same = true; // the request the panel shows: what the operator answers
      const object = `${ctx.key}#request:${ctx.request.id}`;
      if (same && id === "send") {
        const text = norm(valueOf(view, "reply"));
        const origin = view.origin.reply;
        if (text && (!origin || origin === `a|${ctx.host}|${ctx.key}|${ctx.request.id}`)) intend(view, "answer", ctx.host, object, text, {});
      }
      if (same && id === "validate" && ctx.request.choices[0]) intend(view, "answer", ctx.host, object, ctx.request.choices[0], {});
      const choice = /^choice-(\d+)$/.exec(id);
      if (same && choice && ctx.request.choices[Number(choice[1])]) intend(view, "answer", ctx.host, object, ctx.request.choices[Number(choice[1])], {});
    }
    if (view.kind === "page" && ctx.page === "request" && !ctx.request && id === "validate" && !norm(valueOf(view, "request")))
      intend(view, "opening", ctx.host, ctx.key, ctx.key, {});
    if (view.kind === "page" && (id === "retry" || id === "retry-from-conversation") && ctx.problem)
      intend(view, "retry", ctx.host, ctx.key, ctx.key, {});
    // A menu opened by a chat that showed no host yet acts on the project the page shows (its props carry no host).
    const opener = view.opener || (store.get("console.state") as { pilotHost?: string } | undefined)?.pilotHost || undefined;
    if (view.kind === "menu" && opener) {
      const opening = /^pilot-menu-(T-1|FG-729)$/.exec(id);
      if (opening) intend(view, "opening", opener, opening[1]!, opening[1]!, {});
      const fresh = /^pilot-fresh-yes-(T-1|FG-729)$/.exec(id);
      if (fresh && one.confirmFresh === fresh[1]) intend(view, "opening", opener, `${fresh[1]}!fresh`, fresh[1]!, { fresh: true });
      const asking = /^pilot-fresh-(T-1|FG-729)$/.exec(id);
      if (asking) chosenAgain.set(`fresh|${opener}|${asking[1]}`, gesture);
      if (id === "pilot-menu-brief") {
        chosenAgain.set(`brief|${opener}`, gesture);
        picked = pick < 0.5 ? "/x/plans" : "/x/Design notes";
        intend(view, "brief", opener, `${picked}|`, `${picked}|`, {});
      }
      if (id === "brief-deposit" && one.brief?.folder) {
        const name = norm(valueOf(view, "brief"));
        intend(view, "brief", opener, `${one.brief.folder}|${name}`, `${one.brief.folder}|${name}`, {});
      }
    }
    // Moving a text to the conversation shown is the operator's decision: the text now belongs to that conversation.
    if (view.kind === "chat" && (id === "pilot-rebind" || (/^pilot-old-take-/.test(id) && !norm(valueOf(view, "pilot")))) && ctx.conversation) view.origin.pilot = `m|${ctx.host}|${ctx.conversation}`;
  };

  /**
   * A text the screen put in a field by itself (taken back from the store, from another view): the operator's edit of it
   * edits the draft that text belongs to, the owner the model last saw it typed for; unknown when none matches.
   */
  const refreshOrigin = (view: View, name: string) => {
    const value = valueOf(view, name);
    // Unchanged text, unchanged target drawn: nothing to resolve again (the same words may be another owner's after a click).
    const drawnNow = drawnOwner(view, name) ?? "";
    const seenFor = ((view as any).seenFor ??= {}) as Record<string, string>;
    if (value === (view.seen[name] ?? "") && seenFor[name] === drawnNow) return;
    view.seen[name] = value;
    seenFor[name] = drawnNow;
    const prefix = name === "pilot" ? "m|" : name === "brief" ? "b|" : name === "request" ? "p|" : "a|";
    // The same words kept for several owners: the one of the host this view shows first.
    // A chat not read yet shows the project of the page (`pilotHost`), as the screen does.
    const host = (view.props.host as string) || view.one.pilotTalk?.host || view.ctx?.host || (store.get("console.state") as { pilotHost?: string } | undefined)?.pilotHost || "";
    const alike = [...latest].filter(([owner, text]) => owner.startsWith(prefix) && norm(text) !== "" && norm(text) === norm(value));
    // The very text first (« Mardi » is not « Mardi  » for the owner it was kept for), else the same words.
    const exact = alike.filter(([, text]) => text === value);
    const matches = exact.length ? exact : alike;
    const drawn = drawnOwner(view, name);
    // The text of a write still unsettled for the owner drawn, put back in the field from the ledger: that owner's.
    // (a refused text comes back to its field too, even one the operator emptied while it was on its way)
    const ledgerNow = store.get("console.writes") as Record<string, Record<string, any>> | undefined;
    const held = [...Object.values(ledgerNow?.writes ?? {}), ...Object.values(ledgerNow?.drafts ?? {})];
    const fromLedger = name === "pilot" && drawn && (sends.some((one) => one.kind === "message" && `m|${one.host}|${one.object.replace(/^pilot:/, "")}` === drawn && norm(one.text) === norm(value))
      || held.some((one) => one.kind === "message" && `m|${one.host}|${String(one.object).replace(/^pilot:/, "")}` === drawn && norm(one.text) === norm(value)));
    if (fromLedger && norm(value) !== "") matches.unshift([drawn!, value]);
    // A field of the page belongs to the request or ticket its panel shows (the page moves its texts as it changes).
    if ((name === "reply" || name === "request") && drawn) { view.origin[name] = drawn; return; }
    // The owner this field's text already belonged to, still holding those very words: the field still holds its text.
    const kept = view.origin[name] && norm(latest.get(view.origin[name]!) ?? "") === norm(value) && norm(value) !== "" ? matches.find(([owner]) => owner === view.origin[name]) : undefined;
    // The very same text kept for several conversations: the operator cannot tell them apart, any one of them is the one
    // the field shows; the one the screen holds it for (`pilotHeld`), so that the other copy is the one that stays.
    const heldBy = name === "pilot" && exact.length > 1 ? /^pilot:([^#]*)#(?:pilot:(.+)|pending)$/.exec(view.one.pilotHeld ?? "") : null;
    const twin = heldBy ? matches.find(([owner]) => owner === `m|${heldBy[1]}|${heldBy[2] ?? "?"}`) : undefined;
    const match = kept ?? twin ?? matches.find(([owner]) => owner === drawn) ?? (name === "pilot" ? matches.findLast(([owner]) => owner.startsWith(`m|${host}|`)) ?? matches.findLast(([owner]) => owner === "m||?") : undefined) ?? matches.at(-1);
    if (match) view.origin[name] = match[0];
    else delete view.origin[name];
  };

  /** The operator types in a field the view drew. */
  const type = (view: View, name: string, text: string) => {
    const before = valueOf(view, name);
    refreshOrigin(view, name);
    const owner = (!norm(before) || !view.origin[name]) ? drawnOwner(view, name) : view.origin[name];
    if (owner) {
      view.origin[name] = owner;
      latest.set(owner, text);
      keystrokes.set(owner, gesture);
    }
    act(view, () => (name === "brief" ? view.one.briefName.type(text, cx) : view.one.inputs[name].type(text, cx)));
    view.seen[name] = valueOf(view, name);
    // The text expected is the one the operator typed, never what the field holds after the screen's handler.
    // A set name is kept under the host the menu acts on (`menuHost`: its props, else the page's project): that owner.
    if (name === "brief" && owner && norm(text)) {
      const found = Object.entries((store.get("console.typed") as Record<string, { text: string }> | undefined) ?? {})
        .map(([key, one]) => ({ m: /^brief:([^#]*)#(.*)$/.exec(key), one })).find(({ m, one }) => m && norm(one.text) === norm(text) && `b|${m[1]}|${m[2]}` !== owner && m[2] === owner.split("|").slice(2).join("|"));
      if (found && !latest.has(`b|${found.m![1]}|${found.m![2]}`)) {
        const next = `b|${found.m![1]}|${found.m![2]}`;
        latest.delete(owner);
        latest.set(next, text);
        keystrokes.set(next, gesture);
        view.origin[name] = next;
      }
    }
  };

  // ---- invariant 3: no text lost --------------------------------------------------------------------------------
  const kept = () => {
    const found = new Set<string>();
    const walk = (value: unknown) => {
      if (typeof value === "string") { found.add(norm(value)); for (const line of value.split("\n")) found.add(norm(line)); }
      else if (value && typeof value === "object") for (const inner of Object.values(value)) walk(inner);
    };
    for (const [name, value] of store) if (name === "console.typed" || name === "console.writes" || name === "console.details" || name === "console.names") walk(value);
    for (const view of views) if (!view.gone) for (const name of ["pilot", "request", "answer", "again", "reply", "brief"]) for (const line of [valueOf(view, name), ...valueOf(view, name).split("\n")]) found.add(norm(line));
    // An opening carries the précisions: once on its way or arrived, they are where the operator sent them.
    for (const send of sends) if (send.result !== "refused") for (const one of [send.text.split("|").at(-1) ?? "", ...(send.details ?? [])]) found.add(norm(one));
    return found;
  };
  /** The texts still kept somewhere for one family of owners: messages (m), answers and précisions (a, p), names (b). */
  const keptFor = (family: string) => {
    const found = new Set<string>();
    const walk = (value: unknown) => {
      if (typeof value === "string") { found.add(norm(value)); for (const line of value.split("\n")) found.add(norm(line)); }
      else if (value && typeof value === "object") for (const inner of Object.values(value)) walk(inner);
    };
    const mine = (key: string) => family === "m" ? key.startsWith("pilot:") || key.includes("/message/") || key.includes("message")
      : family === "b" ? key.startsWith("brief:") : !key.startsWith("pilot:") && !key.startsWith("brief:") && !key.includes("message");
    const typedStore = store.get("console.typed") as Record<string, unknown> | undefined;
    for (const [key, value] of Object.entries(typedStore ?? {})) if (mine(key)) walk(value);
    const ledger = store.get("console.writes") as Record<string, unknown> | undefined;
    for (const part of ["writes", "drafts", "unplaced"]) for (const [key, value] of Object.entries((ledger?.[part] as Record<string, any>) ?? {})) {
      const kind = value?.kind;
      if (part === "unplaced" || (family === "m" ? kind === "message" : family === "b" ? kind === "brief" : kind === "answer")) { void key; walk(value?.text); }
    }
    const fields = family === "m" ? ["pilot"] : family === "b" ? ["brief"] : ["request", "answer", "again", "reply"];
    for (const view of views) if (!view.gone) for (const name of fields) found.add(norm(valueOf(view, name)));
    return found;
  };
  /**
   * Whether a text typed for an owner is still visible or within reach FOR THAT OWNER: its key in the store, a write or a
   * returned draft of the ledger for that target, a field drawn for it, or a send of that very text made after the last
   * keystroke for it. Never by mere likeness with an older send or another owner's text.
   */
  const reach = (owner: string, text: string): boolean => {
    const [family, host = "", a = "", b = ""] = owner.split("|");
    const want = norm(text);
    const typedNow = (store.get("console.typed") as Record<string, { text: string }> | undefined) ?? {};
    const keys = family === "m" ? (a === "?" ? Object.keys(typedNow).filter((key) => key.endsWith("#pending") && (!host || key.startsWith(`pilot:${host}#`))) : [`pilot:${host}#pilot:${a}`])
      : family === "a" ? [`${host}/${a}#request:${b}`] : family === "p" ? [`${host}/${a}#precision`] : family === "b" ? [`brief:${host}#${owner.split("|").slice(2).join("|")}`] : [];
    // A pending text placed in a conversation of its host (`settlePending`) is still that text.
    if (family === "m" && a === "?") keys.push(...Object.keys(typedNow).filter((key) => /^pilot:[^#]*#pilot:/.test(key) && (!host || key.startsWith(`pilot:${host}#`))));
    const lines = (value: unknown) => typeof value === "string" ? [norm(value), ...value.split("\n").map(norm)] : [];
    if (keys.some((key) => lines(typedNow[key]?.text).includes(want))) return true;
    const strings = (value: unknown, out: string[] = []): string[] => {
      if (typeof value === "string") out.push(...lines(value));
      else if (value && typeof value === "object") for (const inner of Object.values(value)) strings(inner, out);
      return out;
    };
    if (family === "p" && strings(((store.get("console.details") as Record<string, unknown> | undefined) ?? {})[`${host}/${a}`]).includes(want)) return true;
    const targets = (kind: string, entryHost: string, object: string) => (entryHost === host || (family === "m" && !host)) && (
      family === "m" ? kind === "message" && (a === "?" || object === `pilot:${a}`)
      : family === "a" ? kind === "answer" && object === `${a}#request:${b}`
      : family === "p" ? kind === "opening" && object.replace("!fresh", "") === a
      : family === "b" ? kind === "brief" : false);
    const ledger = store.get("console.writes") as Record<string, Record<string, any>> | undefined;
    for (const part of ["writes", "drafts"]) for (const entry of Object.values(ledger?.[part] ?? {}))
      if (targets(entry.kind, entry.host ?? "", entry.object ?? "") && (lines(entry.text).includes(want) || strings(entry.detail?.payload?.details).includes(want) || (family === "b" && entry.detail?.payload?.name === text))) return true;
    const since = keystrokes.get(owner) ?? -1;
    if (sends.some((one) => one.result !== "refused" && one.issued >= since && targets(one.kind, one.host, one.object)
      && (family === "p" ? (one.details ?? []).some((detail) => norm(detail) === want) : family === "b" ? norm(one.object.split("|").at(-1) ?? "") === want : norm(one.text) === want))) return true;
    const fields = family === "m" ? ["pilot"] : family === "b" ? ["brief"] : family === "p" ? ["request"] : ["reply", "answer", "again"];
    for (const view of views) if (!view.gone) for (const name of fields)
      if (lines(valueOf(view, name)).includes(want) && (view.origin[name] === owner || drawnOwner(view, name) === owner || (family === "m" && a === "?" && (view.origin[name] ?? "").startsWith("m|")))) return true;
    return false;
  };
  const conserve = () => {
    // A text that arrived where it was typed for, sent after its last keystroke, is delivered: no longer a draft to keep.
    for (const [owner, text] of [...latest]) {
      const [family, host = "", a = "", b = ""] = owner.split("|");
      const since = keystrokes.get(owner) ?? -1;
      if (sends.some((one) => one.result === "arrived" && one.issued >= since && norm(one.text) === norm(text) && (family === "m" ? one.kind === "message" && (!host || one.host === host) && (a === "?" || one.object === `pilot:${a}`)
        : family === "a" && one.kind === "answer" && one.host === host && one.object === `${a}#request:${b}`))) latest.delete(owner);
    }
    // A pending text (typed before any reading) that met the same words kept for its conversation became that text: the
    // screen keeps one copy (`settlePending`), and the operator's later edits apply to it.
    const typedNow = (store.get("console.typed") as Record<string, { text: string }> | undefined) ?? {};
    // A pending text the screen placed in its conversation (`settlePending`) is that conversation's text from then on.
    for (const [owner, text] of [...latest]) {
      const pending = /^m\|([^|]*)\|\?$/.exec(owner);
      if (!pending || typedNow[`pilot:${pending[1]}#pending`] || typedNow["pilot:#pending"]) continue;
      // The conversation that newly keeps these words (one the model holds already keeps its own copy).
      const placed = Object.entries(typedNow).map(([key, one]) => ({ match: /^pilot:([^#]*)#pilot:(.+)$/.exec(key), one }))
        .filter(({ match, one }) => match && (!pending[1] || match[1] === pending[1]) && !typedNow[`pilot:${match[1]}#pending`] && norm(one.text) === norm(text) && !norm(latest.get(`m|${match[1]}|${match[2]}`) ?? ""));
      if (placed.length !== 1) continue;
      const next = `m|${placed[0]!.match![1]}|${placed[0]!.match![2]}`;
      latest.delete(owner);
      latest.set(next, text);
      if (keystrokes.has(owner)) keystrokes.set(next, Math.max(keystrokes.get(owner)!, keystrokes.get(next) ?? -1));
      for (const view of views) for (const name of Object.keys(view.origin)) if (view.origin[name] === owner) view.origin[name] = next;
    }
    if (!Object.keys(typedNow).some((key) => key.endsWith("#pending")))
      for (const [owner, text] of [...latest]) {
        const pending = /^m\|([^|]*)\|\?$/.exec(owner);
        // Owners whose text went to Pilot are no longer kept by the screen: they hold no copy.
        const sent = (other: string, same: string) => sends.some((one) => one.kind === "message" && one.result !== "refused" && `m|${one.host}|${one.object.replace(/^pilot:/, "")}` === other && norm(one.text) === norm(same));
        const holders = [...latest].filter(([other, same]) => other.startsWith(pending?.[1] ? `m|${pending[1]}|` : "m|") && norm(same) === norm(text) && (other === owner || !sent(other, same))).length;
        const copies = Object.entries(typedNow).filter(([key, one]) => key.startsWith("pilot:") && norm(one.text) === norm(text)).length;
        if (pending && holders > 1 && copies < holders) { // fewer copies kept than owners: merged
          latest.delete(owner);
          // The field that held the pending text now holds the one copy kept: its next edit goes there.
          const survivor = [...latest].find(([other, same]) => other !== owner && other.startsWith(pending[1] ? `m|${pending[1]}|` : "m|") && norm(same) === norm(text))?.[0];
          if (survivor) for (const view of views) for (const name of Object.keys(view.origin)) if (view.origin[name] === owner) view.origin[name] = survivor;
        }

      }
    for (const [owner, text] of latest) {
      if (!norm(text)) continue;
      if (!reach(owner, text)) fail(`invariant 3 (conservation) : « ${text} », tapé pour ${owner}, n’est plus à portée pour sa cible`);
    }
  };

  // ---- a sequence -------------------------------------------------------------------------------------------------
  const page1 = make("page", { part: "page" });
  const nav1 = make("nav", { part: "nav" });
  make("tabs", { part: "tabs" });
  void notices;
  /**
   * Herdr applies the layout the screen set: a Pilot copy whose props changed is replaced (the old one closed), one the
   * layout no longer holds goes, a new one is created and reads; the stack shows the page or Pilot's page.
   */
  const settleLayout = async () => {
    if (!relayout) return;
    relayout = false;
    // CONSOLE_GESTES_VUES=multiples: no installed layout; its copies stay as the gestures made them (after the first ones).
    if (multiple && views.some((view) => view.kind === "chat")) return;
    const wanted = blocks(shown).filter((props) => ["pilot-chat", "pilot-composer", "pilot-head"].includes(props.part as string));
    const same = (a: Record<string, unknown>, b: Record<string, unknown>) => ["part", "host", "terminal"].every((name) => (a[name] ?? "") === (b[name] ?? ""));
    // CONSOLE_GESTES_VUES=multiples: no installed layout holds the copies; none is taken away.
    if (!multiple) for (const view of live()) if ((view.kind === "chat" || view.kind === "head") && !wanted.some((props) => same(props, view.props))) { view.gone = true; void view.one.close?.(); }
    for (const props of wanted) {
      if (live().some((view) => (view.kind === "chat" || view.kind === "head") && same(props, view.props))) continue;
      const { engine: _engine, ...rest } = props;
      const fresh = make(props.part === "pilot-head" ? "head" : "chat", rest);
      if (fresh.kind === "chat") act(fresh, () => fresh.one.readPilot(cx));
      await flush();
    }
  };
  relayout = true;
  await settleLayout();
  act(page1, () => page1.one.refresh(cx));
  await flush();
  act(page1, () => page1.one.carryOut({ kind: "open", key: "FG-729", host: "a" }, cx));
  await flush();
  for (const view of views) draw(view);
  void nav1;

  const gestures: Played[] = [];
  /**
   * The real layout (default): one page, one nav, at most one chat (a new one replaces it: Terminal → Chat, another
   * host), at most one "+" menu; every copy is drawn again after each gesture, as Herdr re-renders every mod at each
   * setShared and a copy at its own notify. CONSOLE_GESTES_VUES=multiples: two pages, two chats, drawings left stale.
   */
  const nextGesture = (): Gesture => {
    const roll = R.next();
    const index = (list: View[]) => views.indexOf(R.pick(list));
    const typing = visible().filter((view) => view.inputs.size > 0);
    if (roll < 0.25 && typing.length) {
      const view = R.pick(typing);
      const name = R.pick([...view.inputs]);
      const text = name === "brief" ? R.pick(["commande-client", "design-notes", "x", ""]) : R.pick(["Mardi", "Mardi ", "Jeudi", "Avant", "Correction importante", "", `${valueOf(view, name)} !`]);
      return { kind: "type", view: views.indexOf(view), field: name, text };
    }
    if (roll < 0.62) {
      const withClicks = visible().filter((view) => view.tree && clickable(view.tree).length);
      if (withClicks.length) {
        const view = R.pick(withClicks);
        return { kind: "click", view: views.indexOf(view), id: R.pick(clickable(view.tree!)), pick: R.next() };
      }
    }
    if (roll < (multiple ? 0.77 : 0.67)) return { kind: "draw", view: index(live()) };
    if (roll < 0.87) return { kind: "poll", view: index(live()) };
    if (roll < 0.95) return { kind: "engine", at: R.next() };
    if (roll < 0.97) return { kind: "world", host: R.pick(["a", "b"] as const), what: R.pick(["block", "busy"] as const) };
    if (roll < 0.985) return { kind: "again", view: index(live().filter((view) => view.kind === "chat")) };
    if (roll < 0.993 && multiple) return { kind: "window", host: R.pick(["a", "b"] as const) };
    return { kind: "second", host: R.pick(["a", "b", ""]) };
  };

  const apply = async (g: Gesture) => {
    const view = "view" in g ? views[g.view] : undefined;
    if ("view" in g && (!view || view.gone)) return;
    // The operator types and clicks only in what the screen shows.
    if ((g.kind === "type" || g.kind === "click") && !visible().includes(view!)) return;
    if (g.kind === "type") {
      if (!view!.inputs.has(g.field)) return;
      // The name field shows only while the menu asks for a name: after « Annuler » the next drawing has none.
      if (g.field === "brief" && view!.one.brief?.state !== "naming") return;
      type(view!, g.field, g.text);
    } else if (g.kind === "click") {
      const node = view!.tree && find(view!.tree, g.id);
      if (!node?.click) return;
      // Intents that last (a message waits for its reading) are dropped once their view clicks again.
      for (let i = intents.length - 1; i >= 0; i--) if (!intents[i]!.lasting) intents.splice(i, 1);
      intentOf(view!, g.id, g.pick);
      const before = kept();
      const beforeFamily = new Map(["m", "a", "b"].map((family) => [family, keptFor(family)]));
      const typedBefore = { ...((store.get("console.typed") as Record<string, { text: string }> | undefined) ?? {}) };
      const detailTexts = () => { const found: string[] = []; const walk = (v: unknown) => { if (typeof v === "string") found.push(norm(v)); else if (v && typeof v === "object") for (const one of Object.values(v)) walk(one); }; walk(store.get("console.details")); return found; };
      const detailsBefore = detailTexts();
      void before;
      overlay = null;
      closed = false;
      const ledgerBefore = structuredClone(((store.get("console.writes") as any)?.writes ?? {}) as Record<string, any>);
      const drawnBefore = textsOf(view!.tree);
      const drawnTree = view!.tree;
      const fieldBefore = view!.kind === "chat" ? valueOf(view!, "pilot") : "";
      const ctxBefore = JSON.stringify({ ...view!.ctx, here: undefined });
      const mine = intents.filter((one) => one.gesture === gesture);
      act(view!, () => node.click!({}, cx));
      await flush();
      // « Reprendre la main »: frees only the target of the write it lifted, and only the one drawn.
      if (/abandon/.test(g.id)) {
        const after = ((store.get("console.writes") as any)?.writes ?? {}) as Record<string, any>;
        for (const [key, entry] of Object.entries(ledgerBefore)) {
          if (entry.phase !== "unknown" || (after[key] && after[key].attempt === entry.attempt && after[key].phase === "unknown")) continue;
          const [host, kind, object] = JSON.parse(key) as [string, string, string];
          // The target the link is drawn for: the request or conversation the panel shows, the ticket of the page, the
          // project of the menu. Lifting any other write is a violation.
          const ctx = view!.ctx ?? {};
          const drawnKind = /^pilot-old-/.test(g.id) ? "message" : g.id.replace(/^abandon-/, "");
          // In the chat: the write of the text the field holds (its owner), or of an earlier conversation's panel entry.
          const fieldOwner = view!.origin.pilot && /^m\|([^|]*)\|(.+)$/.exec(view!.origin.pilot);
          // An answer's way out sits under the request it is drawn for (`answer-way-out-<id>`), else in the panel shown.
          const wayOut = (holders(drawnTree, g.id) ?? []).map((one) => /^answer-way-out-(.+)$/.exec(one)?.[1]).find(Boolean) ?? ctx.request?.id;
          const expected = view!.kind === "page" ? (drawnKind === "answer" ? wayOut && { host: ctx.host, object: `${ctx.key}#request:${wayOut}` } : { host: ctx.host, object: ctx.key })
            : view!.kind === "chat" ? (/^pilot-old-/.test(g.id) || !ctx.read ? { host: ctx.host, object: undefined } : { host: ctx.host, object: `pilot:${ctx.conversation}`, or: fieldOwner ? `pilot:${fieldOwner[2]}` : undefined })
            : { host: view!.opener || ((store.get("console.state") as { pilotHost?: string } | undefined)?.pilotHost ?? ""), object: undefined };
          if (kind !== drawnKind || !expected || (expected.host && host !== expected.host) || (expected.object !== undefined && object !== expected.object && object !== (expected as { or?: string }).or))
            fail(`invariant 2 (unicité) : « reprendre la main » (${g.id}) dessiné pour ${expected ? `${expected.host}/${expected.object ?? "*"}` : "rien"} libère ${host}/${kind}/${object}`);
          for (const send of sends) if (send.kind === kind && send.host === host && send.result !== "pending" && send.result !== "refused"
            && (send.object === object || send.object.replace("!fresh", "") === object || send.object.startsWith(`${object}|`) || (kind === "brief" && send.object.toLowerCase().includes(`/${object}|`)) || (kind === "brief" && send.object.endsWith(`|${object}`)))) send.abandoned = true;
        }
      }
      // A control drawn active that does nothing: no write, nothing new said, and the next drawing shows the same target.
      const lost = mine.filter((one) => intents.includes(one));
      if (lost.length && view!.kind !== "menu") {
        draw(view!);
        const now = textsOf(view!.tree);
        const said = now.some((text) => !drawnBefore.includes(text));
        const same = JSON.stringify({ ...view!.ctx, here: undefined }) === ctxBefore && find(view!.tree, g.id)?.click;
        if (!said && same) fail(`invariant 1 (cible) : « ${g.id} », actif pour ${lost[0]!.host}/${lost[0]!.object} « ${lost[0]!.text} », ne fait rien et l’écran n’en dit rien`);
      }
      if (overlay && view!.kind === "chat") {
        for (const one of views) if (one.kind === "menu" && !one.gone) { one.gone = true; void one.one.close?.(); }
        // The host of the view that opened it: its conversation's, else the project its page head shows.
        const opener = (view!.ctx?.plus as string | undefined) || undefined;
        const menu = make("menu", { ...(overlay as Record<string, unknown>), overlay: "o" }, opener);
        draw(menu);
      }
      if (closed && view!.kind === "menu") view!.gone = true;
      // « L’adresser à la conversation actuelle », « Le reprendre… »: the operator moves the text to the conversation shown.
      // The conversation drawn: this copy's reading, else the one its drawing shows (read by another copy).
      // The conversation drawn when the operator clicked (the screen may read another one after a refusal).
      const drawnCtx = JSON.parse(ctxBefore) as { host?: string; conversation?: string | null };
      const talk = drawnCtx.conversation ? { host: drawnCtx.host ?? "", conversation: drawnCtx.conversation } : undefined;
      // « Le reprendre… » takes an earlier text only into an empty field (a text in the field stays where it is).
      if (/pilot-rebind|pilot-old-take/.test(g.id) && talk?.conversation && !(/pilot-old-take/.test(g.id) && norm(fieldBefore))) {
        // The field as the next drawing shows it: the text the store now keeps for the conversation shown.
        const movedText = ((store.get("console.typed") as Record<string, { text: string }> | undefined) ?? {})[`pilot:${talk.host}#pilot:${talk.conversation}`]?.text ?? "";
        const value = valueOf(view!, "pilot") || movedText;
        // Only when the screen did move it: the store keeps that text for the conversation drawn (else it read first).
        if (norm(value) && norm(movedText) === norm(value)) {
          for (const [owner, text] of latest) if (owner.startsWith("m|") && norm(text) === norm(value)) latest.delete(owner);
          const owner = `m|${talk.host}|${talk.conversation}`;
          latest.set(owner, value);
          view!.origin.pilot = owner;
          view!.seen.pilot = value;
        }
      }
      // « Effacer », « Annuler »: the operator's explicit erasing of the texts the click took away.
      // The kept texts the click erased, by owner: the model's owners of those keys.
      const typedAfter = (store.get("console.typed") as Record<string, { text: string }> | undefined) ?? {};
      const erased = Object.keys(typedBefore).filter((key) => !typedAfter[key]?.text?.trim()).map((key) => {
        let m;
        if ((m = /^pilot:([^#]*)#pilot:(.*)$/.exec(key))) return `m|${m[1]}|${m[2]}`;
        if ((m = /^brief:([^#]*)#(.*)$/.exec(key))) return `b|${m[1]}|${m[2]}`;
        if ((m = /^([^/]*)\/([^#]*)#request:(.*)$/.exec(key))) return `a|${m[1]}|${m[2]}|${m[3]}`;
        if ((m = /^([^/]*)\/([^#]*)#precision$/.exec(key))) return `p|${m[1]}|${m[2]}`;
        return "";
      });
      // « Retirer » a précision kept for the opening: the operator's erasing of that précision.
      if (/^precision-drop-/.test(g.id)) {
        const after = detailTexts();
        for (const [owner, text] of latest) if (owner.startsWith("p|") && detailsBefore.includes(norm(text)) && !after.includes(norm(text))) latest.delete(owner);
      } else if (/drop|brief-cancel/.test(g.id) && erased.some(Boolean)) {
        for (const owner of erased) if (owner) latest.delete(owner);
        // A text the model still holds as pending (typed before any reading) that the screen had placed in its conversation.
        const gone = Object.keys(typedBefore).filter((key) => !typedAfter[key]?.text?.trim()).map((key) => norm(typedBefore[key]!.text));
        for (const [owner, text] of latest) if (/^m\|[^|]*\|\?$/.test(owner) && gone.includes(norm(text))) latest.delete(owner);
      } else if (/drop|brief-cancel/.test(g.id)) {
        // « Effacer » on a text kept while waiting for its conversation (pending): that text is erased, whichever field shows it.
        if (g.id.startsWith("pilot-old-drop")) {
          const gone = Object.keys(typedBefore).filter((key) => key.endsWith("#pending") && !typedAfter[key]?.text?.trim()).map((key) => norm(typedBefore[key]!.text));
          for (const [owner, text] of [...latest]) if (/^m\|[^|]*\|\?$/.test(owner) && gone.includes(norm(text))) latest.delete(owner);
        }
        const family = g.id.startsWith("pilot-") ? "m" : g.id.startsWith("brief") ? "b" : "a";
        const after = keptFor(family);
        const prefixes = family === "m" ? ["m|"] : family === "b" ? ["b|"] : ["a|", "p|"];
        for (const [owner, text] of latest) {
          if (!prefixes.some((prefix) => owner.startsWith(prefix))) continue;
          if ((beforeFamily.get(family)!.has(norm(text)) && !after.has(norm(text))) || g.id === "brief-cancel") latest.delete(owner);
        }
      }
      for (let i = intents.length - 1; i >= 0; i--) if (!intents[i]!.lasting) intents.splice(i, 1);
    } else if (g.kind === "draw") draw(view!);
    else if (g.kind === "poll") {
      if (view!.kind === "page") act(view!, () => { view!.one.takeCommand(cx); view!.one.follow(cx); view!.one.relist(cx); });
      if (view!.kind === "chat") act(view!, () => view!.one.readPilot(cx));
      await flush();
    } else if (g.kind === "engine") {
      if (!pending.length) return;
      const [one] = pending.splice(Math.floor(g.at * pending.length), 1);
      one!.resolve();
      await flush();
    } else if (g.kind === "world") {
      if (g.what === "block") world[g.host].problem = true;
      else world[g.host].accepts = !world[g.host].accepts;
    } else if (g.kind === "again") {
      // Terminal, then Chat: the layout draws a new copy of the chat; Herdr closes the old one.
      view!.gone = true;
      void view!.one.close?.();
      const { engine: _engine, ...rest } = view!.props;
      const fresh = make("chat", rest);
      act(fresh, () => fresh.one.readPilot(cx));
      await flush();
      draw(fresh);
    } else if (g.kind === "window") {
      if (live().filter((one) => one.kind === "page").length >= 2) return;
      const page = make("page", { part: "page" });
      make("nav", { part: "nav" });
      act(page, () => page.one.refresh(cx));
      await flush();
      act(page, () => page.one.carryOut({ kind: "open", key: "FG-729", host: g.host }, cx));
      await flush();
      draw(page);
    } else if (g.kind === "second") {
      if (live().filter((one) => one.kind === "chat").length >= 2) return;
      // One chat copy per project (its `host` prop), as the layout holds them: never two drafts of one project's chat.
      // A chat without alias shows the project of the page: it counts as that project's.
      const projectOf = (host: unknown) => (host as string) || (store.get("console.state") as { pilotHost?: string } | undefined)?.pilotHost || "a";
      if (multiple && live().some((one) => one.kind === "chat" && projectOf(one.props.host) === projectOf(g.host))) return;
      // Real layout: the chat's props change (another project's host): the layout holds it, Herdr replaces the copy.
      if (!multiple) {
        shown = lib.consoleLayout("/e/engine.sh", g.host === "b" ? "b-control/agent" : "a-control/agent", activeChild(shown) === "console-pilot" ? "pilot" : "console", "chat", false, g.host);
        relayout = true;
        await settleLayout();
        for (const one of live()) if (one.kind === "chat") draw(one);
        return;
      }
      const chat = make("chat", { part: "pilot-chat", host: g.host });
      act(chat, () => chat.one.readPilot(cx));
      await flush();
      draw(chat);
    }
  };

  const total = script ? script.length : length;
  for (gesture = 0; gesture < total && !failure; gesture++) {
    const g: Played = script ? script[gesture]! : nextGesture();
    // Herdr draws the other copies again after a setShared, a little later: sometimes the next gesture comes first.
    if (!script && !multiple && R.chance(0.25)) g.stale = true;
    gestures.push(g);
    if (trace) console.log(`${gesture}. ${JSON.stringify(g)}`);
    await apply(g);
    await settleLayout();
    // The copy that took the gesture draws again at once (its own notify); the others when Herdr redraws after a setShared.
    // CONSOLE_GESTES_VUES=multiples: only the copy that took the gesture; the others keep their drawings until a « draw ».
    for (const one of live()) if ((!multiple && !g.stale) || ("view" in g && views[g.view] === one && g.kind !== "draw")) draw(one);
    if (errors.length) fail(`exception : ${errors[0]}`);
    conserve();
    if (trace) console.log(`    latest ${JSON.stringify([...latest])} origin ${JSON.stringify(live().filter((one) => one.kind === "chat" || one.kind === "page").map((one) => [views.indexOf(one), one.origin, drawnOwner(one, one.kind === "chat" ? "pilot" : "reply"), one.kind === "page" ? valueOf(one, "reply") : [valueOf(one, "pilot"), one.one.pilotSeen, one.one.pilotHeld]]))}`);
    if (trace) console.log(`    typed ${JSON.stringify(store.get("console.typed") ?? {})} chats ${JSON.stringify(live().filter((one) => one.kind === "chat").map((one) => [one.one.pilotTalk?.host, one.one.pilotTalk?.conversation?.slice(-2), act(one, () => one.one.pilotHostOf()), one.ctx, views.indexOf(one)]))} ${failure ?? ""}`);
  }
  // Leave nothing running: whatever is still on its way resolves, then the invariants once more.
  while (!failure && pending.length) {
    pending.shift()!.resolve();
    await flush();
    conserve();
  }
  return { gestures, ...(failure ? { failure } : {}) };
}

/** The shortest sequence found that still breaks an invariant: gestures removed one at a time while it fails. */
async function shrink(seed: number, gestures: Played[]): Promise<{ gestures: Played[]; failure: string }> {
  let best = gestures;
  let failure = (await play(seed, 0, best)).failure ?? "";
  let budget = 400;
  for (let changed = true; changed && budget > 0;) {
    changed = false;
    for (let i = best.length - 1; i >= 0 && budget > 0; i--) {
      budget--;
      const candidate = [...best.slice(0, i), ...best.slice(i + 1)];
      const outcome = await play(seed, 0, candidate);
      if (outcome.failure) { best = candidate; failure = outcome.failure; changed = true; }
    }
  }
  return { gestures: best, failure };
}

// The short run is the default of every `pnpm test` (about 3 s); the whole exploration, 1500 sequences (about 40 s), runs
// in CI on each push to main (.github/workflows/ci.yml: CONSOLE_GESTES=1500). Ask for it with the variable.
const SEQUENCES = Number(process.env.CONSOLE_GESTES ?? 100);
const FIRST = Number(process.env.CONSOLE_GESTES_SEED ?? 1);
const LENGTH = Number(process.env.CONSOLE_GESTES_LONGUEUR ?? 40);

// CONSOLE_GESTES_REJOUER='[...]' (a minimal sequence as printed) with CONSOLE_GESTES_SEED: replayed once, traced.
if (process.env.CONSOLE_GESTES_REJOUER) test("rejouer", async () => {
  const outcome = await play(FIRST, 0, JSON.parse(process.env.CONSOLE_GESTES_REJOUER!));
  if (outcome.failure) assert.fail(outcome.failure);
  console.log("sans échec");
});
else test(`exploration : ${SEQUENCES} suites de ${LENGTH} gestes, graines ${FIRST} à ${FIRST + SEQUENCES - 1}`, { timeout: 30 * 60_000 }, async () => {
  const started = Date.now();
  for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
    const outcome = await play(seed, LENGTH);
    if (!outcome.failure) continue;
    const minimal = await shrink(seed, outcome.gestures);
    const lines = minimal.gestures.map((g, i) => `  ${i}. ${JSON.stringify(g)}`).join("\n");
    if (process.env.CONSOLE_GESTES_CATALOGUE) { console.log(`graine ${seed} : ${minimal.failure}\n${lines}`); continue; }
    assert.fail(`graine ${seed} : ${minimal.failure}\nsuite minimale (${minimal.gestures.length} gestes, rejouée avec la graine ${seed}) :\n${lines}`);
  }
  console.log(`exploration : ${SEQUENCES} suites sans échec en ${Math.round((Date.now() - started) / 1000)} s (graines ${FIRST} à ${FIRST + SEQUENCES - 1})`);
});

// The PR list of the validate column: forge sync's reading of GitHub first, else the PR the runtime recorded.
test("each pull request of a ticket in pr-review says its state on GitHub, a merge outside the base as a problem", () => {
  const pr = (state: string, url: string | null, mergedInto: string[] = []) => ({ subtask: "T-1.2", state, url, mergedInto, base: "main" });
  const tone = (...args: unknown[]) => lib.pullRequestSaid(...args).tone;
  assert.equal(tone(pr("open", "https://github.com/o/web/pull/29"), { number: 28 }), "todo");
  assert.equal(tone(pr("merged", "https://github.com/o/web/pull/27")), "done");
  assert.equal(tone(pr("elsewhere", "https://github.com/o/web/pull/28", ["agent/T-1.1"])), "problem");
  assert.equal(tone(undefined, { number: 28 }), "todo");
  assert.equal(tone(undefined), "todo");
});

test("an open pull request still stacked on the branch below it is a problem: merged now, it would land there", () => {
  const pr = { subtask: "T-1.2", state: "open", url: "https://github.com/o/web/pull/31", mergedInto: [], base: "main", openInto: "agent/T-1.1" };
  assert.equal(lib.pullRequestSaid(pr).tone, "problem");
  assert.equal(lib.pullRequestSaid({ ...pr, openInto: "main" }).tone, "todo");
});
