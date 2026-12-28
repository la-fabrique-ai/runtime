// The rows of « Exécuteurs »: the size, the machine, the network exit, the added packages, and the preparation (the version played, on how many executors, whether the clone of this
// machine holds the same version), and the output of one executor at a time. A row the host does not give is left out, never filled.
import type { HostSize, PrepareOverview, TeamMember } from "../../engine/contract.ts";
import type { Loadable } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import { lastLines, oneLine } from "./clean.ts";
import type { Gesture, OutputModel, OutputState, Row } from "./types.ts";

const W = WORDS.projectPage;
const MODIFY = (id: string): Gesture => ({ kind: "terminal", id, label: W.modify });
const row = (id: string, label: string, value: string, more: Partial<Row> = {}): Row => ({ id, label, value, mono: false, tone: "normal", detail: null, detailTone: "quiet", gestures: [], ...more });

/** « 4GiB » as « 4 Go »: the sizes forge writes, in the words of the page. */
export function memoryWords(text: string | null): string | null {
  if (text === null) return null;
  const m = text.match(/^(\d+(?:\.\d+)?)\s*([KMGT])i?B$/);
  return m === null ? oneLine(text, 24) : `${m[1]} ${m[2] === "G" ? "Go" : m[2] === "M" ? "Mo" : m[2] === "T" ? "To" : "Ko"}`;
}
const bytesWords = (bytes: number): string => `${Math.round((bytes / 2 ** 30) * 10) / 10} Go`;
const hex = (fingerprint: string | null | undefined): string | null => (typeof fingerprint === "string" && /^[0-9a-f]{7,64}$/.test(fingerprint) ? fingerprint.slice(0, 7) : null);

function prepareRow(prepare: Loadable<PrepareOverview> | undefined): Row {
  const id = "prepare";
  if (prepare === undefined || prepare.phase === "loading") return row(id, W.rows.prepare, "", { reading: true });
  if (prepare.phase === "failed") return row(id, W.rows.prepare, W.output.failed, { tone: "quiet" });
  const p = prepare.value;
  if (!p.supported) return row(id, W.rows.prepare, W.prepare.unsupported, { tone: "quiet", detail: W.prepare.unsupportedDetail });
  const local = p.local.state === "read" ? (p.local.same === undefined ? "unknown" : p.local.same ? "same" : "other") : p.local.state;
  // « Envoyer une version »: the folder of this machine's clone is read, and it is not the version the host keeps.
  const send: Gesture[] = p.local.state === "read" && p.local.same !== true && p.local.repository !== undefined ? [{ kind: "here", id: `send:${oneLine(p.local.repository, 40)}`, label: W.prepare.send }] : [];
  const version = hex(p.script?.fingerprint);
  if (p.script === null || version === null) return row(id, W.rows.prepare, W.prepare.none, { tone: "quiet", detail: W.prepare.noneDetail, prepare: { version: null, played: null, present: null, local }, gestures: send });
  const e = p.executors;
  const facts = { version, played: e?.played ?? null, present: e?.present ?? null, local } as const;
  const counts = e === undefined ? [] : [...(e.failed > 0 ? [W.prepare.failed(e.failed)] : []), ...(e.redo > 0 ? [W.prepare.redo(e.redo)] : []), ...(e.rebuilding.length > 0 ? [W.prepare.rebuilding(e.rebuilding.length)] : [])];
  const other = p.local.state === "read" && p.local.same === false ? hex(p.local.fingerprint) ?? "?" : "";
  const where = local === "other" ? W.prepare.local.other(other) : W.prepare.local[local];
  return row(id, W.rows.prepare, W.prepare.version(version, facts.played, facts.present), {
    detail: [...counts, where].join(" · "), detailTone: local === "other" || counts.length > 0 ? "missing" : "quiet", prepare: facts,
    gestures: [...(e !== undefined && e.present > 0 ? [{ kind: "here" as const, id: "output", label: W.prepare.showOutput }] : []), ...send],
  });
}

export function executorRows(size: HostSize, prepare: Loadable<PrepareOverview> | undefined): Row[] {
  const e = size.executors;
  const size1 = row("size", W.rows.size, W.size.count(e.count, e.kind), { detail: W.size.detail(memoryWords(e.memory), e.cpu, memoryWords(e.disk), memoryWords(size.control.memory)) || null, gestures: [MODIFY("size")] });
  const machine = size.machine === undefined ? [] : [row("machine", W.rows.machine, W.machine.value(bytesWords(size.machine.memoryBytes), size.machine.cpus),
    { detail: size.machine.reserveBytes === undefined ? null : W.machine.reserve(bytesWords(size.machine.reserveBytes)) })];
  const net = size.settings?.executors;
  const egress = net === undefined || (net.strict === undefined && net.egressExceptions === undefined) ? []
    : [row("egress", W.rows.egress, net.strict === true ? W.egress.strict : W.egress.open, { detail: W.egress.detail(net.strict ?? null, net.egressExceptions ?? null), gestures: [MODIFY("egress")] })];
  const packages = row("packages", W.rows.packages, size.packages.length === 0 ? W.packages.none : size.packages.map((p) => oneLine(p, 40)).join(" "), { mono: size.packages.length > 0, tone: size.packages.length === 0 ? "quiet" : "normal", gestures: [MODIFY("packages")] });
  return [size1, ...machine, ...egress, packages, prepareRow(prepare)];
}

/** « Voir la sortie »: the executors that played the script (the present ones the host gave a state for), the one chosen, and its output; null while the output is closed. */
export function outputModel(output: OutputState, team: Loadable<TeamMember[]> | undefined): OutputModel | null {
  if (!output.open) return null;
  const members = team?.phase === "ready" ? team.value.filter((m) => m.kind === "executor" && m.present && m.prepare !== undefined) : [];
  const names = members.map((m) => oneLine(m.name, 64)).filter((n) => n !== "");
  const failed = members.find((m) => m.prepare?.state === "failed");
  const selected = output.executor !== null && names.includes(output.executor) ? output.executor : failed !== undefined ? oneLine(failed.name, 64) : names[0] ?? null;
  const executors = members.map((m) => ({ name: oneLine(m.name, 64), selected: oneLine(m.name, 64) === selected, state: m.prepare?.state ?? null }));
  if (selected === null) return { executors, selected, body: { kind: "none" } };
  const read = output.reads.get(selected);
  if (read === undefined || read.phase === "loading") return { executors, selected, body: { kind: "reading" } };
  if (read.phase === "failed") return { executors, selected, body: { kind: "failed", error: oneLine(read.error, 300) } };
  const o = read.value;
  const { lines, clipped } = lastLines(o.text, 200, 400);
  return { executors, selected, body: { kind: "text", head: W.output.head(oneLine(o.executor, 64), o.state, typeof o.seconds === "number" ? o.seconds : null), lines, clipped, stale: read.stale } };
}
