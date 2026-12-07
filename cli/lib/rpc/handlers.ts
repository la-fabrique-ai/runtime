// Verbe → handler. Les tâches suivantes du plan remplacent chaque bouchon par la
// fonction d'aujourd'hui, déplacée derrière la table.
import { PROTOCOL, RpcError } from "../protocol/envelope.ts";
import { VERBS, type VerbName } from "../protocol/verbs.ts";
import type { Handler, Handlers } from "./server.ts";

// Ce que rend hello : ni projet ni état, seulement ce que ce forge sait de lui-même.
export const helloData = (commit: string | null) => ({ protocol: PROTOCOL as 1, commit, verbs: Object.keys(VERBS) });

const stub = <V extends VerbName>(verb: V): Handler<V> => async () => {
  throw new RpcError("internal", `${verb} is not implemented yet`);
};

export const HANDLERS: Handlers = {
  // Le serveur répond à hello lui-même, avec le commit de la release, sans projet.
  "hello": async () => helloData(null),
  "status": stub("status"),
  "tickets.list": stub("tickets.list"),
  "ticket.read": stub("ticket.read"),
  "ticket.revision": stub("ticket.revision"),
  "brief.read": stub("brief.read"),
  "ticket.new": stub("ticket.new"),
  "ticket.prepare": stub("ticket.prepare"),
  "ticket.note": stub("ticket.note"),
  "ticket.tell": stub("ticket.tell"),
  "ticket.spec-request": stub("ticket.spec-request"),
  "ticket.request-change": stub("ticket.request-change"),
  "ticket.approve": stub("ticket.approve"),
  "ticket.cancel": stub("ticket.cancel"),
  "ticket.retry": stub("ticket.retry"),
  "request.answer": stub("request.answer"),
  "pilot.messages": stub("pilot.messages"),
  "pilot.send": stub("pilot.send"),
  "pilot.start": stub("pilot.start"),
  "pilot.open": stub("pilot.open"),
};
