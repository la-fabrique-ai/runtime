// Verbe → handler. Les tâches suivantes du plan remplacent chaque bouchon par la
// fonction d'aujourd'hui, déplacée derrière la table.
import { PROTOCOL, RpcError } from "../protocol/envelope.ts";
import { VERBS, type VerbName } from "../protocol/verbs.ts";
import type { Handler, Handlers } from "./server.ts";
import { actionsOf } from "./actions.ts";
import { readBrief, readRevision, readStatus, readTicket, readTickets } from "./reads.ts";
import { gesture } from "./gestures.ts";

// Ce que rend hello : ni projet ni état, seulement ce que ce forge sait de lui-même.
export const helloData = (commit: string | null) => ({ protocol: PROTOCOL as 1, commit, verbs: Object.keys(VERBS) });

const stub = <V extends VerbName>(verb: V): Handler<V> => async () => {
  throw new RpcError("internal", `${verb} is not implemented yet`);
};

export const HANDLERS: Handlers = {
  // Le serveur répond à hello lui-même, avec le commit de la release, sans projet.
  "hello": async () => helloData(null),
  "status": (ctx, p) => readStatus(ctx, p),
  "tickets.list": (ctx, p, params) => readTickets(ctx, p, params),
  "ticket.read": async (ctx, p, params) => {
    const data = await readTicket(ctx, p, params);
    return { ...data, actions: actionsOf(data) };
  },
  "ticket.revision": (ctx, _p, params) => readRevision(ctx, params),
  "brief.read": async (_ctx, p, params) => readBrief(p, params),
  // Chaque geste : son op au canal réservé, ses paramètres comme champs.
  "ticket.new": (ctx, p, params, by) => gesture(ctx, p, "new", params, by),
  "ticket.prepare": (ctx, p, params, by) => gesture(ctx, p, "prepare", params, by),
  "ticket.note": (ctx, p, params, by) => gesture(ctx, p, "note", params, by),
  "ticket.tell": (ctx, p, params, by) => gesture(ctx, p, "tell", params, by),
  "ticket.spec-request": (ctx, p, params, by) => gesture(ctx, p, "spec-request", params, by),
  "ticket.request-change": (ctx, p, params, by) => gesture(ctx, p, "request-change", params, by),
  "ticket.approve": (ctx, p, params, by) => gesture(ctx, p, "approve", params, by),
  "ticket.cancel": (ctx, p, params, by) => gesture(ctx, p, "cancel", params, by),
  "ticket.retry": (ctx, p, params, by) => gesture(ctx, p, "retry", params, by),
  "request.answer": (ctx, p, params, by) => gesture(ctx, p, "answer", params, by),
  "pilot.messages": stub("pilot.messages"),
  "pilot.send": stub("pilot.send"),
  "pilot.start": stub("pilot.start"),
  "pilot.open": stub("pilot.open"),
};
