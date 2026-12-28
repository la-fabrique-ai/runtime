// One card of « Dépôts »: the host's access, the mode, the base, the clone on this machine, the CI of forge (its command; no last result, the host does not give one) and the other settings.
// What is missing is orange: no deployment key, no clone, no CI, a repository the host cannot read. From four repositories on, a card is one line until it is opened.
import type { HostSize } from "../../engine/contract.ts";
import { WORDS } from "../words.ts";
import { oneLine } from "./clean.ts";
import type { Gesture, RepositoryCard, Row } from "./types.ts";

const W = WORDS.projectPage;
/** From this many repositories each one is folded into a line. */
export const FOLD_FROM = 4;
const row = (id: string, label: string, value: string, more: Partial<Row> = {}): Row => ({ id, label, value, mono: false, tone: "normal", detail: null, detailTone: "quiet", gestures: [], ...more });
const terminal = (id: string, label: string = W.modify): Gesture => ({ kind: "terminal", id, label });

export function repositoryCard(one: HostSize["repositories"][number], settings: boolean, folded: boolean): RepositoryCard {
  const name = oneLine(one.name, 40);
  const id = `repo:${name}`;
  const clone = one.clone === undefined ? null : oneLine(one.clone, 300) || null;
  const missing: RepositoryCard["missing"] = [
    ...(one.readable === false ? ["unreadable" as const] : []), ...(one.deployKey ? [] : ["no-key" as const]), ...(clone === null ? ["no-clone" as const] : []),
    ...(settings && one.ci === undefined ? ["no-ci" as const] : []),
  ];
  const rows: Row[] = [
    one.deployKey ? row(`${id}:access`, W.rows.access, W.access.key, { detail: W.access.keyDetail })
      : row(`${id}:access`, W.rows.access, W.access.noKey, { tone: "missing", detail: W.access.noKeyDetail, gestures: [terminal(`${id}:key`, W.createKey)] }),
    one.contributor === true ? row(`${id}:mode`, W.rows.mode, W.modes.contributor, { detail: W.modes.contributorDetail, gestures: [terminal(`${id}:mode`)] })
      : row(`${id}:mode`, W.rows.mode, W.modes.supervised, { detail: W.modes.supervisedDetail, gestures: [terminal(`${id}:mode`)] }),
    row(`${id}:base`, W.rows.base, one.base === null ? W.base.unknown : oneLine(one.base, 40), { mono: one.base !== null, tone: one.base === null ? "quiet" : "normal", gestures: [terminal(`${id}:base`)] }),
    clone === null ? row(`${id}:clone`, W.rows.clone, W.clone.none, { tone: "missing", detail: W.clone.noneDetail }) : row(`${id}:clone`, W.rows.clone, clone, { mono: true }),
    ...(settings ? [one.ci === undefined ? row(`${id}:ci`, W.rows.ci, W.ci.none, { tone: "quiet", detail: W.ci.noneDetail, gestures: [terminal(`${id}:ci`)] })
      : row(`${id}:ci`, W.rows.ci, oneLine(one.ci.command, 1000), { mono: true, gestures: [terminal(`${id}:ci`)] })] : []),
  ];
  // « Autres réglages »: only what the host gave (the CI's delay, Git LFS, the specs folder).
  const other = [
    ...(one.ci?.timeoutSeconds === undefined ? [] : [W.ci.timeout(one.ci.timeoutSeconds)]),
    ...(one.lfs === undefined ? [] : [W.other.lfs(one.lfs)]),
    ...(one.specDir === undefined ? [] : [W.other.specDir(one.specDir === null ? null : oneLine(one.specDir, 200) || null)]),
  ];
  if (other.length > 0) rows.push(row(`${id}:other`, W.rows.other, other.join(" · "), { tone: "quiet", gestures: [terminal(`${id}:other`)] }));
  return {
    id, name, repo: oneLine(one.repo, 120), base: one.base === null ? null : oneLine(one.base, 40),
    readable: one.readable === null ? null : { ok: one.readable }, missing, folded, rows: folded ? [] : rows,
    gestures: [terminal(`${id}:remove`, W.remove)],
  };
}
