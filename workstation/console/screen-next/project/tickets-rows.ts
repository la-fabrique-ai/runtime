// The rows of « Les tickets »: the connector (Markdown files on the host, a Studio, or the host's own adapter), where the briefs come from, the prefix of the numbers, and the identity of
// the commits. What the host does not say is left out (the page says once that the settings are missing); nothing is made up.
import type { HostSize } from "../../engine/contract.ts";
import { WORDS } from "../words.ts";
import { oneLine } from "./clean.ts";
import type { Gesture, Row } from "./types.ts";

const W = WORDS.projectPage;
const MODIFY = (id: string): Gesture => ({ kind: "terminal", id, label: W.modify });
const row = (id: string, label: string, value: string, more: Partial<Row> = {}): Row => ({ id, label, value, mono: false, tone: "normal", detail: null, detailTone: "quiet", gestures: [], ...more });

export function ticketRows(size: HostSize): Row[] {
  const t = size.settings?.tickets;
  // A Studio the project is connected to is read from `project.read` itself, so it is known even from a host that gives no settings.
  const connector = t?.connector ?? (size.studio !== undefined ? "studio" : undefined);
  const studio = size.studio;
  const rows: Row[] = [];
  if (connector === "markdown") rows.push(row("connector", W.rows.connector, W.connector.markdown, { detail: W.connector.noStudio, gestures: [{ kind: "terminal", id: "studio", label: W.connectStudio }] }));
  else if (connector === "studio") {
    const origin = studio === undefined ? W.connector.studio : oneLine(studio.origin, 120);
    rows.push(row("connector", W.rows.connector, origin === "" ? W.connector.studio : origin, { mono: studio !== undefined,
      detail: studio === undefined ? null : W.connector.studioDetail(oneLine(studio.organisation, 60) || null, oneLine(studio.backlog, 40) || null) || null, gestures: [MODIFY("studio")] }));
  } else if (connector === "adapter") rows.push(row("connector", W.rows.connector, W.connector.adapter, { detail: W.connector.adapterDetail, gestures: [MODIFY("connector")] }));
  const b = size.settings?.briefs;
  if (b?.studio !== undefined) rows.push(row("briefs", W.rows.briefs, W.briefs.studio, { detail: `${oneLine(b.studio.folder, 200)} · ${oneLine(b.studio.set, 80)}`, gestures: [MODIFY("briefs")] }));
  else if (b?.dir !== undefined) rows.push(row("briefs", W.rows.briefs, W.briefs.host, { detail: oneLine(b.dir, 200), gestures: [MODIFY("briefs")] }));
  if (t?.prefix !== undefined) rows.push(row("prefix", W.rows.prefix, oneLine(t.prefix, 16), { mono: true, detail: connector === "studio" ? W.prefix.studioDetail : W.prefix.detail }));
  else if (connector === "studio" && t !== undefined) rows.push(row("prefix", W.rows.prefix, W.prefix.fromStudio, { tone: "quiet" }));
  if (t?.gitIdentity === null) rows.push(row("identity", W.rows.identity, W.identity.host, { detail: W.identity.detail, gestures: [MODIFY("identity")] }));
  else if (t?.gitIdentity !== undefined) rows.push(row("identity", W.rows.identity, `${oneLine(t.gitIdentity.name, 100)} <${oneLine(t.gitIdentity.email, 200)}>`, { detail: W.identity.own, gestures: [MODIFY("identity")] }));
  return rows;
}
