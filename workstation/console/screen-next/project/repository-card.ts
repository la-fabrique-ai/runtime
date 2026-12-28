// One card of « Dépôts »: the host's access, the mode, the base, the clone on this machine, the CI of forge (its command; no last result, the host does not give one) and the other settings.
// What is missing is orange: no deployment key, no clone, no CI, a repository the host cannot read. From four repositories on, a card is one line until it is opened.
import type { HostSize } from "../../engine/contract.ts";
import { WORDS } from "../words.ts";
import { oneLine } from "./clean.ts";
import type { Edits } from "./edit-types.ts";
import { pickerModel } from "./picker-model.ts";
import type { Gesture, RepositoryCard, Row } from "./types.ts";

const W = WORDS.projectPage;
/** From this many repositories each one is folded into a line. */
export const FOLD_FROM = 4;
const row = (id: string, label: string, value: string, more: Partial<Row> = {}): Row => ({ id, label, value, mono: false, tone: "normal", detail: null, detailTone: "quiet", gestures: [], ...more });
const here = (id: string, label: string): Gesture => ({ kind: "here", id, label });
const terminal = (id: string, label: string = W.modify): Gesture => ({ kind: "terminal", id, label });

/** `ciWrite`: the host announces the verb that writes the CI, so the CI is edited here; else the terminal. `edits`: what the human has open. */
export function repositoryCard(one: HostSize["repositories"][number], settings: boolean, folded: boolean, edits: Edits, ciWrite: boolean): RepositoryCard {
  const name = oneLine(one.name, 40);
  const id = `repo:${name}`;
  const clone = one.clone === undefined ? null : oneLine(one.clone, 300) || null;
  const missing: RepositoryCard["missing"] = [
    ...(one.readable === false ? ["unreadable" as const] : []), ...(one.deployKey ? [] : ["no-key" as const]), ...(clone === null ? ["no-clone" as const] : []),
    ...(settings && one.ci === undefined ? ["no-ci" as const] : []),
  ];
  const ciEdit = ciWrite && edits.ci?.repository === name ? edits.ci : null;
  const picker = edits.picker?.repository === name ? edits.picker : null;
  const ciValue = one.ci === undefined ? null : oneLine(one.ci.command, 1000);
  const ciGesture = ciWrite ? [here(`ci-edit:${name}`, W.modify)] : [terminal(`${id}:ci`)];
  const rows: Row[] = [
    one.deployKey ? row(`${id}:access`, W.rows.access, W.access.key, { detail: W.access.keyDetail })
      : row(`${id}:access`, W.rows.access, W.access.noKey, { tone: "missing", detail: W.access.noKeyDetail, gestures: [terminal(`${id}:key`, W.createKey)] }),
    one.contributor === true ? row(`${id}:mode`, W.rows.mode, W.modes.contributor, { detail: W.modes.contributorDetail, gestures: [terminal(`${id}:mode`)] })
      : row(`${id}:mode`, W.rows.mode, W.modes.supervised, { detail: W.modes.supervisedDetail, gestures: [terminal(`${id}:mode`)] }),
    row(`${id}:base`, W.rows.base, one.base === null ? W.base.unknown : oneLine(one.base, 40), { mono: one.base !== null, tone: one.base === null ? "quiet" : "normal", gestures: [terminal(`${id}:base`)] }),
    clone === null ? row(`${id}:clone`, W.rows.clone, W.clone.none, { tone: "missing", detail: W.clone.noneDetail, gestures: [here(`clone-pick:${name}`, picker === null ? W.clone.pick : W.clone.close)] })
      : row(`${id}:clone`, W.rows.clone, clone, { mono: true, gestures: [here(`clone-pick:${name}`, picker === null ? W.clone.pick : W.clone.close)] }),
    ...(settings ? [ciEdit !== null ? row(`${id}:ci`, W.rows.ci, "", { editor: { kind: "ci", changed: ciEdit.text.trim() !== (ciEdit.from?.command ?? ""), saving: ciEdit.saving, error: ciEdit.error === null ? null : oneLine(ciEdit.error, 300) } })
      : one.ci === undefined ? row(`${id}:ci`, W.rows.ci, W.ci.none, { tone: "quiet", detail: W.ci.noneDetail, gestures: ciGesture })
      : row(`${id}:ci`, W.rows.ci, ciValue ?? "", { mono: true, gestures: ciGesture })] : []),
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
    gestures: [here(`remove:${name}`, W.remove)],
    picker: picker === null ? null : pickerModel(picker, one.repo), removing: edits.remove === name,
  };
}
