// « Ce poste » (T-210.3): the folder `forge` runs from, its version, whether it is up to date with origin/main (as the last fetch left it, no network), whether its dependencies are installed,
// and the version of the assembled screen. A value this machine cannot read honestly is « inconnue », never guessed. There is no « Recharger » (see docs/console.md).
import type { StationState } from "../../engine/contract.ts";
import { WORDS } from "../words.ts";
import { readingRow, row } from "./row.ts";
import type { StationModel } from "./types.ts";

const W = WORDS.hostsPage;

function originWords(origin: StationState["origin"]): string {
  switch (origin.state) {
    case "current": return W.station.origin.current;
    case "unknown": return W.station.origin.unknown;
    case "behind": return W.station.origin.behind(origin.count);
    case "ahead": return W.station.origin.ahead(origin.count);
    case "diverged": return W.station.origin.diverged(origin.behind, origin.ahead);
  }
}

export function stationModel(station: StationState | undefined, failed: boolean): StationModel {
  if (station === undefined) {
    if (failed) return { phase: "failed", rows: [] };
    return { phase: "reading", rows: [readingRow("forge", W.rows.forge), readingRow("console", W.rows.console)] };
  }
  const behind = station.origin.state === "behind" || station.origin.state === "diverged";
  return {
    phase: "ready",
    rows: [
      row("forge", W.rows.forge, station.folder === null ? W.station.folderUnknown : W.station.folder(station.folder), {
        mono: station.folder !== null, tone: station.folder === null ? "quiet" : "normal",
        detail: [W.station.version(station.version), originWords(station.origin), W.station.dependencies[station.dependencies]].join(" · "),
        detailTone: behind || station.dependencies === "outdated" || station.dependencies === "missing" ? "warning" : "quiet",
      }),
      row("console", W.rows.console, W.station.screen(station.screen), { tone: station.screen === null ? "quiet" : "normal", detail: station.screen === null ? W.station.screenDetail : null }),
    ],
  };
}
