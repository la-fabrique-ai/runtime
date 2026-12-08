// Le statut d'OpenCode pour son terminal hc, que converge pose dans
// ~/.config/opencode/plugin/forge-status.js. Claude Code et Codex disent
// d'eux-mêmes s'ils travaillent, attendent ou ont fini (OSC 7501, le protocole
// de statut des programmes) ; OpenCode non. Sans statut, hc ne sait rien de la
// session : le chat de la console ne s'ouvre pas, et rien ne voit un exécuteur
// démarrer ou finir. Ce plugin le dit pour la session principale seulement
// (celles des sous-agents ont un parent) : working pendant un tour, done à sa
// fin, blocked quand une permission ou une question attend la personne.
import { openSync, writeSync } from "node:fs";

let tty;
try { tty = openSync("/dev/tty", "w"); } catch { tty = undefined; }

// Un enregistrement OSC 7501 : des champs clé=valeur séparés par « : ».
const say = (fields) => {
  if (tty === undefined) return;
  try { writeSync(tty, `\x1b]7501;${fields}:app=opencode\x07`); } catch { /* plus de terminal */ }
};

export const ForgeStatus = async ({ client }) => {
  const roots = new Map();
  const isRoot = async (id) => {
    if (typeof id !== "string") return false;
    if (!roots.has(id)) {
      try {
        const r = await client.session.get({ path: { id } });
        roots.set(id, !r.data?.parentID);
      } catch {
        roots.set(id, false);
      }
    }
    return roots.get(id);
  };
  say("state=idle");
  return {
    event: async ({ event }) => {
      const p = event.properties ?? {};
      switch (event.type) {
        case "session.created":
        case "session.updated":
          if (typeof p.info?.id === "string") roots.set(p.info.id, !p.info.parentID);
          return;
        case "session.status":
          if (await isRoot(p.sessionID)) say(p.status?.type === "idle" ? "state=done" : "state=working");
          return;
        case "permission.asked":
        case "permission.updated":
          if (await isRoot(p.sessionID)) say("state=blocked:reason=permission");
          return;
        case "question.asked":
          if (await isRoot(p.sessionID)) say("state=blocked:reason=question");
          return;
        case "permission.replied":
        case "question.replied":
        case "question.rejected":
          if (await isRoot(p.sessionID)) say("state=working");
          return;
      }
    },
  };
};
