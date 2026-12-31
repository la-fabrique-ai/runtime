// Verbe → handler : chacun, la fonction d'aujourd'hui déplacée derrière la table.
import { PROTOCOL } from "../../../shared/src/workstation-api/envelope.ts";
import { VERBS, type Result } from "../../../shared/src/workstation-api/verbs.ts";
import type { Handlers } from "./server.ts";
import { hostCapabilities } from "./capabilities.ts";

// Ce que rend hello : ni projet ni état, seulement ce que ce forge sait de lui-même.
// `capabilities` et `commitDate` sont optionnels pour le poste (un hôte plus ancien ne les rend pas) ;
// la date est omise quand l'hôte ne la connaît pas (un checkout). La liste décrit, elle n'autorise rien.
export const helloData = async (commit: string | null, commitDate: string | null = null) => ({
  protocol: PROTOCOL as 1, commit, ...(commitDate === null ? {} : { commitDate }), verbs: Object.keys(VERBS), capabilities: await hostCapabilities(),
});

// Chaque module de handlers est chargé au premier verbe qui en a besoin : un `hello` ou une lecture
// ne charge pas le reste (docs/reading.md, « Cost of a call »).
const reads = () => import("./reads.ts");
const workflow = () => import("./ticket-workflow.ts");
const pilot = () => import("./pilot.ts");
const agents = () => import("./agents.ts");
const previewEnv = () => import("./preview-env.ts");
const launch = () => import("./launch.ts");
const executors = () => import("./executors.ts");
const actions = () => import("./actions.ts");
const briefs = () => import("./briefs.ts");
const briefRequests = () => import("./brief-requests.ts");
const drafts = () => import("./drafts.ts");
const captures = () => import("./captures.ts");
const contributor = () => import("./contributor.ts");
const expiresAt = async (deadline: number) =>
  (await import("../services/sessions/pilot-deadline.ts")).hostUptimeMs() + (deadline - Date.now()) - 5_000;

export const HANDLERS: Handlers = {
  // Le serveur répond à hello lui-même, avec le commit de la release, sans projet.
  "hello": async () => helloData(null),
  "status": async (ctx, p) => (await reads()).readStatus(ctx, p),
  "tickets.list": async (ctx, p, params) => (await reads()).readTickets(ctx, p, params),
  "ticket.read": async (ctx, p, params) => {
    const data = await (await reads()).readTicket(ctx, p, params);
    // T-181.2 : le champ facultatif des captures du dernier dossier de la QA (capacité `ticket.captures`), ajouté sans rien changer du reste.
    const mark = (await captures()).screenUnseenOf(params.id);
    return { ...data, actions: (await actions()).actionsOf(data), captures: (await captures()).capturesFieldOf(params.id), ...(mark ? { screenUnseen: mark } : {}) };
  },
  "capture.read": async (_ctx, _p, params) => (await captures()).readCapture(params),
  "ticket.revision": async (ctx, _p, params) => (await reads()).readRevision(ctx, params),
  "brief.read": async (_ctx, p, params) => (await reads()).readBrief(p, params),
  "briefs.list": async (_ctx, p) => (await reads()).readBriefSets(p),
  "briefs.citations": async (_ctx, p, params) => (await reads()).readBriefCitations(p, params),
  "briefs.columns": async (ctx, p, params) => (await import("./brief-columns.ts")).writeColumns(ctx, p, params),
  // T-160 : le retrait d'un brief, l'accusé de réception et la lecture des numéros. L'envoi et la réception d'un jeu restent par SSH.
  "briefs.remove": async (ctx, p, params) => (await briefs()).removeBrief(ctx, p, params),
  "briefs.sent": async (_ctx, p, params) => (await briefs()).confirmSentVerb(p, params),
  "briefs.versions": async (_ctx, p, params) => (await briefs()).readVersions(p, params),
  // T-214 : « Créer les tickets » d'un brief déposé (capacité `briefs.requests`) : la demande, son état, son retrait, les options d'un brief sans ticket.
  "briefs.request-tickets": async (ctx, p, params) => (await briefRequests()).requestTickets(ctx, p, params),
  "briefs.requests": async (ctx) => (await briefRequests()).readRequestsVerb(ctx),
  "briefs.request-withdraw": async (_ctx, _p, params) => (await briefRequests()).withdrawRequest(params),
  "briefs.options-set": async (ctx, p, params, by) => (await briefRequests()).setBriefOptions(ctx, p, params, by),
  // T-262.3 : le brouillon d'un brief (capacité `briefs.drafts`), canal de l'humain seul.
  "drafts.list": async (_ctx, p) => (await drafts()).listDraftsVerb(p),
  "drafts.read": async (_ctx, p, params) => (await drafts()).readDraftVerb(p, params),
  "drafts.deposit": async (_ctx, p, params) => (await drafts()).depositDraftVerb(p, params),
  "drafts.delete": async (_ctx, p, params) => (await drafts()).deleteDraftVerb(p, params),
  // Le carnet : lu par le canal de l'humain (le contenu d'une entrée ne sort que par là).
  "notebook.read": async (ctx, _p, params) => (await reads()).readNotebook(ctx, params),
  "notebook.consolidate": async (ctx) => (await reads()).consolidateNotebook(ctx),
  "project.read": async (ctx) => (await reads()).readProjectVerb(ctx),
  "project.ci-write": async (ctx, _p, params) => (await import("./project-ci.ts")).writeRepositoryCi(ctx, params),
  // Le clone d'un exécuteur : ce qu'il porte, et l'abandon de sa branche (irréversible, sur la pointe lue).
  "executor.branch": async (ctx, p, params) => (await executors()).readExecutorBranch(ctx, p, params),
  "executor.prepare-output": async (ctx, p, params) => (await executors()).readExecutorPrepareOutput(ctx, p, params),
  "executor.abandon": async (ctx, p, params) => (await executors()).abandonExecutorBranch(ctx, p, params),
  // Chaque geste : son op au canal réservé, ses paramètres comme champs.
  "ticket.new": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "new", params, by, { deadline }),
  "ticket.prepare": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "prepare", params, by, { deadline }),
  "ticket.note": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "note", params, by, { deadline }),
  "ticket.comment": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "comment-ticket", params, by, { deadline }),
  "ticket.pause": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "pause-ticket", params, by, { deadline }),
  "ticket.resume": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "resume-ticket", params, by, { deadline }),
  // T-160 : les trois gestes en deux temps. Seuls `id`, le sens et `confirm` (schéma strict) deviennent des champs de la requête ;
  // fermer a le délai de la commande de l'hôte (100 s : il relit chaque branche), le verbe son budget de 110 s.
  "ticket.chain": async (ctx, p, params, by, deadline) => (await workflow()).gesture<Result<"ticket.chain">>(ctx, p, "chain-ticket", { id: params.id, chain: params.on, ...(params.confirm === true ? { confirm: true } : {}) }, by, { deadline }),
  "ticket.pass": async (ctx, p, params, by, deadline) => (await workflow()).gesture<Result<"ticket.pass">>(ctx, p, "pass-ticket", { id: params.id, pass: params.on, ...(params.confirm === true ? { confirm: true } : {}) }, by, { deadline }),
  "ticket.merged": async (ctx, p, params, by, deadline) => (await workflow()).gesture<Result<"ticket.merged">>(ctx, p, "merge-ticket", { id: params.id, ...(params.confirm === true ? { confirm: true } : {}), ...(params.word === true ? { word: true } : {}) }, by, { deadline, timeoutMs: 100_000 }),
  "ticket.tell": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "tell", params, by, { deadline }),
  "ticket.spec-request": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "spec-request", params, by, { deadline }),
  "ticket.withdraw-change": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "withdraw-change", params, by, { deadline }),
  "ticket.resume-cancelled": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "resume-cancelled", params, by, { deadline }),
  "ticket.decide-brief": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "decide-brief", params, by, { deadline }),
  "ticket.request-change": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "request-change", params, by, { deadline }),
  "ticket.launch": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "launch", params, by, { deadline }),
  "ticket.option": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "option", params, by, { deadline }),
  "ticket.approve": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "approve", params, by, { deadline }),
  "ticket.cancel": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "cancel", params, by, { deadline }),
  "ticket.cancel-subtask": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "cancel-subtask", params, by, { deadline }),
  "ticket.depends-add": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "depends-add", params, by, { deadline }),
  "ticket.depends-remove": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "depends-remove", params, by, { deadline }),
  "ticket.priority": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "priority", params, by, { deadline }),
  "ticket.replace": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "replace", params, by, { deadline }),
  "ticket.retry": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "retry", params, by, { deadline }),
  "request.answer": async (ctx, p, params, by, deadline) => (await workflow()).gesture(ctx, p, "answer", params, by, { deadline }),
  // Le Pilote : son délai sur l'horloge de l'hôte, 5 s avant la fin du budget, pour
  // que la réponse parte avant le timeout du serveur.
  "pilot.messages": async (ctx) => (await pilot()).pilotMessages(ctx),
  "pilot.send": async (ctx, _p, params, _by, deadline) => (await pilot()).pilotSend(ctx, params, await expiresAt(deadline)),
  "pilot.start": async (ctx, p, params, _by, deadline) => (await pilot()).pilotStart(ctx, p, params, await expiresAt(deadline)),
  "pilot.restart-drop": async () => (await pilot()).pilotRestartDrop(),
  "pilot.open": async (ctx, p, params, _by, deadline) => (await pilot()).pilotOpen(ctx, p, params, await expiresAt(deadline)),
  // Les réglages des agents.
  "agents.read": async (ctx, _p, params) => (await agents()).readAgents(ctx, params),
  "agents.write": async (ctx, _p, params) => (await agents()).writeAgents(ctx, params),
  // La liste de lancement d'un dépôt du projet.
  "launch.read": async (_ctx, p, params) => (await launch()).readLaunch(p, params),
  "launch.write": async (_ctx, p, params) => (await launch()).writeLaunch(p, params),
  // Les variables d'environnement de la prévisualisation d'un dépôt (des valeurs de test, chez l'hôte).
  "preview-env.read": async (_ctx, p, params) => (await previewEnv()).readPreviewEnvVerb(p, params),
  "preview-env.write": async (_ctx, p, params) => (await previewEnv()).writePreviewEnvVerb(p, params),
  // Le parcours du mode contributeur : où il en est, le lien, la clé, « prêt ? », le réglage d'un dépôt, le retrait.
  "contributor.state": async (ctx, p) => (await contributor()).contributorState(ctx, p),
  "contributor.link": async (_ctx, _p, params) => (await contributor()).contributorLink(params),
  "contributor.key": async (ctx, _p, params) => (await contributor()).contributorKey(ctx, params),
  "contributor.check": async (ctx, _p, params) => (await contributor()).contributorCheck(ctx, params),
  "contributor.set": async (ctx, p, params) => (await contributor()).contributorSet(ctx, p, params),
  "contributor.remove": async (ctx) => (await contributor()).contributorRemove(ctx),
  // Les variables d'un dépôt retiré du projet : les nommer, puis les retirer (jamais un effet d'un autre verbe).
  "preview-env.orphans": async (_ctx, p) => (await previewEnv()).orphansVerb(p),
  "preview-env.forget": async (_ctx, p, params) => (await previewEnv()).forgetVerb(p, params),
};
