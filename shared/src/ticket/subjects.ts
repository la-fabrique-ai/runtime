// Le deuxième étage du carnet (T-128) : les sujets, ce qu'une consolidation tire des observations (T-113). Une observation
// n'est jamais changée ni retirée par un agent ; un sujet est un début de brief qui en regroupe, avec un texte qui se
// comprend seul. Une observation est « en attente » tant qu'aucun sujet ne la porte et qu'aucune consolidation ne l'a mise
// de côté (le carnet de l'orchestrateur le déduit : rien n'est écrit sur l'observation).
//
// Ce module est la forme d'un sujet, celle du résultat qu'un agent rend, et UNE vérification de ce résultat contre ce
// qu'on lui a donné (`verifyConsolidation`), que l'hôte applique au `done` et que l'orchestrateur applique encore avant
// d'écrire. Le résultat est un texte d'agent : gardé et montré, jamais obéi. Un agent détourné peut mal regrouper ou
// mal écrire ; il ne peut ni faire disparaître une observation, ni cacher une faille urgente, ni changer un sujet que
// l'humain a retenu ou écarté. Le contrôle des secrets est celui de l'hôte (la liste est chez lui), pas d'ici.
import { createHash } from "node:crypto";
import { HIDDEN, isEmptyTitle } from "../safe-text/title.ts";
import { NOTEBOOK_KINDS, OBSERVATION_FILES_MAX, OBSERVATION_FILE_MAX, OBSERVATION_TEXT_MAX, OBSERVATION_TITLE_MAX, type NotebookKind } from "../container-api/missions.ts";
import { isTicketId } from "./model.ts";
import { isEntryId } from "./notebook.ts";

// L'importance d'un sujet : trois niveaux, d'après son genre, le nombre de fois vu et sa fraîcheur. Elle sert à trier, rien
// d'autre : elle ne fait partir aucun travail, et l'urgence n'en dépend pas.
export const SUBJECT_IMPORTANCES = ["low", "medium", "high"] as const;
export type SubjectImportance = (typeof SUBJECT_IMPORTANCES)[number];
// L'état d'un sujet : `open` est à l'agent ; `retained` et `dismissed` (le geste de l'humain, d'un autre brief du lot)
// ne le sont plus : il ne les change ni ne les rouvre, une observation nouvelle peut s'y ajouter, rien de plus.
export const SUBJECT_STATES = ["open", "retained", "dismissed"] as const;
export type SubjectState = (typeof SUBJECT_STATES)[number];
// Pourquoi une observation est mise de côté : déjà réglée dans le code, déjà couverte par un ticket ou un brief (nommé),
// pas assez précise pour agir.
export const SET_ASIDE_REASONS = ["fixed", "covered", "vague"] as const;
export type SetAsideReason = (typeof SET_ASIDE_REASONS)[number];

// Les bornes : un titre et un texte comme ceux d'une observation, au plus 50 sujets rendus, des listes d'identifiants bornées
// (une mission lit au plus CONSOLIDATE_PENDING_MAX observations en attente, les plus anciennes d'abord ; le reste attend la suivante).
export const SUBJECTS_MAX = 50;
export const SUBJECT_TITLE_MAX = OBSERVATION_TITLE_MAX;
export const SUBJECT_TEXT_MAX = OBSERVATION_TEXT_MAX;
export const SUBJECT_OBSERVATIONS_MAX = 500;
export const CONSOLIDATE_PENDING_MAX = 200;
// Ce que l'hôte accepte d'un cadre : au plus 200 sujets, et `known` (T-137).
export const SUBJECTS_FRAME_MAX = 4 * SUBJECTS_MAX;
export const CONSOLIDATE_KNOWN_MAX = 2000;
export const SET_ASIDE_REF_MAX = 200;

export type SubjectBody = { title: string; kind: NotebookKind; files: string[]; text: string; importance: SubjectImportance };

// Un sujet tel que l'orchestrateur le garde et le montre. Le nombre de fois vu est le nombre de ses observations.
export type Subject = SubjectBody & {
  id: string; urgent: boolean; state: SubjectState; observations: string[];
  // Quand il a été écrit ou changé pour la dernière fois, et par quelle consolidation (l'évènement de son `done`).
  at: string; event: string | null;
};
// Une observation mise de côté, avec sa raison, que la page montre : `ref` nomme le ticket ou le brief d'un `covered`.
export type SetAside = { observation: string; reason: SetAsideReason; ref: string | null };
export type StoredSetAside = SetAside & { at: string; event: string | null };

// Ce qu'une consolidation rend : la liste des sujets ouverts refaite (`id` null : un sujet nouveau ; un id : un sujet gardé,
// changé ou regroupé ; un sujet retenu ou écarté n'y figure que pour recevoir une observation nouvelle, à l'identique), et
// pour chaque observation en attente où elle est allée (dans l'`observations` d'un sujet, ou dans `setAside`).
export type ResultSubject = SubjectBody & { id: string | null; urgent: boolean; observations: string[] };
export type ConsolidationResult = { subjects: ResultSubject[]; setAside: SetAside[] };

// Ce que l'orchestrateur a donné à la mission, que l'hôte garde pour vérifier le résultat : les observations en attente,
// toutes celles qu'un sujet porte ou qui attendent (`known`, avec leur urgence), les sujets avec leur état et l'empreinte de
// ce qu'ils disent (le texte d'un sujet retenu n'est pas recopié : son empreinte suffit à voir qu'il n'est pas changé).
// Pourquoi une consolidation due ne peut pas partir (T-137), un code fermé que la lecture du carnet rend : la consigne ne tient
// pas même réduite, le carnet dépasse les bornes de l'hôte (200 sujets, 2 000 observations connues), ou aucun dépôt n'est connu.
export const CONSOLIDATION_BLOCKS = ["instruction-too-large", "notebook-too-large", "no-repository"] as const;
export type ConsolidationBlock = (typeof CONSOLIDATION_BLOCKS)[number];

export type FrameSubject = { id: string; state: SubjectState; digest: string; observations: string[] };
export type ConsolidationFrame = { pending: string[]; known: { id: string; urgent: boolean }[]; subjects: FrameSubject[] };

// Un refus de ce module : l'hôte en fait un refus de `done` (ForgeError), l'orchestrateur un résultat non écrit. Le shared du
// contrôle n'importe pas `system/context` : une classe à lui.
export class ConsolidationRefusal extends Error {}
const ForgeError = ConsolidationRefusal;

export const subjectId = (event: string, rank: number): string => `sj-${event}-${rank}`;

export const subjectDigest = (b: SubjectBody): string =>
  createHash("sha256").update(JSON.stringify([b.title, b.kind, b.files, b.text, b.importance])).digest("hex");

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bytes = (t: string): number => Buffer.byteLength(t, "utf8");
const list = (n: number): string => (n === 1 ? "" : "s");

function fields(where: string, o: Record<string, unknown>, allowed: readonly string[]): void {
  const extra = Object.keys(o).filter((k) => !allowed.includes(k));
  if (extra.length > 0) throw new ForgeError(`${where}: unknown field${list(extra.length)}: ${extra.map((k) => JSON.stringify(k.slice(0, 40))).join(", ")}`);
}

// Une ligne sans caractère de contrôle ni invisible : ce qui s'affiche sur un terminal et dans un ticket (shared/src/safe-text).
const oneLine = (t: string): boolean => !/[\r\n]/.test(t) && t.replace(HIDDEN, "") === t;
// Un texte : les sauts de ligne et les tabulations passent, aucun autre caractère de contrôle ni invisible.
const cleanText = (t: string): boolean => t.replace(/[\n\r\t]/g, "").replace(HIDDEN, "") === t.replace(/[\n\r\t]/g, "");

// La forme d'un sujet que l'agent écrit : un titre d'une ligne, un texte qui se comprend seul, des fichiers d'une ligne.
function parseBody(o: Record<string, unknown>, at: string): SubjectBody {
  if (typeof o.title !== "string" || o.title.trim() === "" || !oneLine(o.title) || bytes(o.title) > SUBJECT_TITLE_MAX) {
    throw new ForgeError(`${at}.title must be one clean non-empty line of at most ${SUBJECT_TITLE_MAX} bytes`);
  }
  if (o.title.trimStart().startsWith("#") || isEmptyTitle(o.title)) throw new ForgeError(`${at}.title must say something and not start with #`);
  if (typeof o.text !== "string" || o.text.trim() === "" || !cleanText(o.text) || bytes(o.text) > SUBJECT_TEXT_MAX) {
    throw new ForgeError(`${at}.text must be a clean non-empty text of at most ${SUBJECT_TEXT_MAX} bytes`);
  }
  if (typeof o.kind !== "string" || !(NOTEBOOK_KINDS as readonly string[]).includes(o.kind)) throw new ForgeError(`${at}.kind must be one of ${NOTEBOOK_KINDS.join(", ")}`);
  if (typeof o.importance !== "string" || !(SUBJECT_IMPORTANCES as readonly string[]).includes(o.importance)) {
    throw new ForgeError(`${at}.importance must be one of ${SUBJECT_IMPORTANCES.join(", ")}`);
  }
  const files = o.files ?? [];
  if (!Array.isArray(files) || files.length > OBSERVATION_FILES_MAX) throw new ForgeError(`${at}.files is a list of at most ${OBSERVATION_FILES_MAX} files`);
  files.forEach((f, j) => {
    if (typeof f !== "string" || f.trim() === "" || !oneLine(f) || bytes(f) > OBSERVATION_FILE_MAX) throw new ForgeError(`${at}.files[${j}] must be one clean line`);
  });
  return { title: o.title, kind: o.kind as NotebookKind, files: files as string[], text: o.text, importance: o.importance as SubjectImportance };
}

function ids(v: unknown, at: string, max: number): string[] {
  if (!Array.isArray(v) || v.length > max || !v.every(isEntryId)) throw new ForgeError(`${at} must be a list of at most ${max} observation ids`);
  return v as string[];
}

// Le résultat d'une consolidation, écrit par un agent : exactement `subjects` et `setAside`, chaque champ vérifié.
// La forme seule ; ce que le résultat dit des observations se vérifie contre le cadre (`verifyConsolidation`).
export function parseConsolidationResult(v: unknown): ConsolidationResult {
  if (!isObj(v)) throw new ForgeError("done: the notebook result must be an object");
  fields("done: notebook result", v, ["subjects", "setAside"]);
  if (!Array.isArray(v.subjects) || v.subjects.length > SUBJECTS_MAX) throw new ForgeError(`done: notebook result.subjects must be a list of at most ${SUBJECTS_MAX} subjects (an empty list is a valid result)`);
  if (!Array.isArray(v.setAside) || v.setAside.length > CONSOLIDATE_KNOWN_MAX) throw new ForgeError("done: notebook result.setAside must be a list");
  const subjects = v.subjects.map((s: unknown, i: number): ResultSubject => {
    const at = `notebook result.subjects[${i}]`;
    if (!isObj(s)) throw new ForgeError(`done: ${at} must be an object`);
    fields(`done: ${at}`, s, ["id", "title", "kind", "files", "text", "importance", "urgent", "observations"]);
    const id = s.id ?? null;
    if (id !== null && !isEntryId(id)) throw new ForgeError(`done: ${at}.id must be null (a new subject) or the id of a subject you were given`);
    if (typeof s.urgent !== "boolean") throw new ForgeError(`done: ${at}.urgent must be true or false`);
    const observations = ids(s.observations, `done: ${at}.observations`, SUBJECT_OBSERVATIONS_MAX);
    if (observations.length === 0) throw new ForgeError(`done: ${at}.observations is empty: a subject groups at least one observation`);
    return { id: id as string | null, ...parseBody(s, `done: ${at}`), urgent: s.urgent, observations };
  });
  const setAside = v.setAside.map((s: unknown, i: number): SetAside => {
    const at = `done: notebook result.setAside[${i}]`;
    if (!isObj(s)) throw new ForgeError(`${at} must be an object`);
    fields(at, s, ["observation", "reason", "ref"]);
    if (!isEntryId(s.observation)) throw new ForgeError(`${at}.observation must be an observation id`);
    if (typeof s.reason !== "string" || !(SET_ASIDE_REASONS as readonly string[]).includes(s.reason)) {
      throw new ForgeError(`${at}.reason must be one of ${SET_ASIDE_REASONS.join(", ")}`);
    }
    const ref = s.ref ?? null;
    if (s.reason === "covered") {
      // Le ticket ou le brief qui couvre, nommé : un id de ticket, ou le chemin d'un brief, sur une ligne.
      if (typeof ref !== "string" || ref.trim() === "" || !oneLine(ref) || bytes(ref) > SET_ASIDE_REF_MAX) {
        throw new ForgeError(`${at}.ref must name the ticket or the brief that covers it (one line of at most ${SET_ASIDE_REF_MAX} bytes)`);
      }
      if (/^T-/.test(ref) && !isTicketId(ref)) throw new ForgeError(`${at}.ref is not a ticket id`);
    } else if (ref !== null) {
      throw new ForgeError(`${at}.ref goes with the reason covered only`);
    }
    return { observation: s.observation, reason: s.reason as SetAsideReason, ref };
  });
  return { subjects, setAside };
}

// Ce que l'orchestrateur envoie à l'hôte avec la mission : la forme, et la cohérence (rien d'inconnu dans un sujet).
export function parseConsolidationFrame(v: unknown): ConsolidationFrame {
  const bad = (m: string): never => { throw new ForgeError(`assign: mission.consolidation: ${m}`); };
  if (!isObj(v)) return bad("must be an object");
  fields("assign: mission.consolidation", v, ["pending", "known", "subjects"]);
  const pending = ids(v.pending, "assign: mission.consolidation.pending", CONSOLIDATE_PENDING_MAX);
  if (!Array.isArray(v.known) || v.known.length > CONSOLIDATE_KNOWN_MAX) return bad(`known is a list of at most ${CONSOLIDATE_KNOWN_MAX} observations`);
  const known = v.known.map((k: unknown) => {
    if (!isObj(k) || !isEntryId(k.id) || typeof k.urgent !== "boolean") return bad("known holds {id, urgent}");
    fields("assign: mission.consolidation.known", k, ["id", "urgent"]);
    return { id: k.id as string, urgent: k.urgent as boolean };
  });
  if (new Set(known.map((k) => k.id)).size !== known.length) return bad("known holds an observation twice");
  if (!Array.isArray(v.subjects) || v.subjects.length > SUBJECTS_FRAME_MAX) return bad("subjects is a list");
  const subjects = v.subjects.map((s: unknown): FrameSubject => {
    if (!isObj(s) || !isEntryId(s.id) || !(SUBJECT_STATES as readonly unknown[]).includes(s.state) || typeof s.digest !== "string" || !/^[0-9a-f]{64}$/.test(s.digest)) {
      return bad("subjects holds {id, state, digest, observations}");
    }
    fields("assign: mission.consolidation.subjects", s, ["id", "state", "digest", "observations"]);
    return { id: s.id as string, state: s.state as SubjectState, digest: s.digest as string, observations: ids(s.observations, "assign: mission.consolidation.subjects.observations", CONSOLIDATE_KNOWN_MAX) };
  });
  if (new Set(subjects.map((s) => s.id)).size !== subjects.length) return bad("subjects holds a subject twice");
  const knownIds = new Set(known.map((k) => k.id));
  if (!pending.every((p) => knownIds.has(p)) || !subjects.every((s) => s.observations.every((o) => knownIds.has(o)))) return bad("an observation is not in known");
  return { pending, known, subjects };
}

const few = (xs: string[]): string => `${xs.slice(0, 3).join(", ")}${xs.length > 3 ? `, and ${xs.length - 3} more` : ""}`;

// Ce que le résultat doit tenir contre ce que la mission a reçu (le cadre) ; refuse en entier, sans rien appliquer.
// 1. Chaque observation en attente, et chaque observation d'un sujet ouvert, figure exactement une fois : dans un sujet, ou mise de côté.
// 2. Aucune observation inconnue n'est citée, aucune d'un sujet retenu ou écarté ne bouge.
// 3. Une observation urgente n'est jamais mise de côté, et un sujet est urgent exactement quand l'une des siennes l'est.
// 4. Un sujet retenu ou écarté est rendu à l'identique (même empreinte), avec toutes ses observations, plus au plus des observations en attente.
export function verifyConsolidation(frame: ConsolidationFrame, result: ConsolidationResult): void {
  const urgent = new Map(frame.known.map((k) => [k.id, k.urgent]));
  const pending = new Set(frame.pending);
  const owner = new Map<string, FrameSubject>();
  for (const s of frame.subjects) for (const o of s.observations) owner.set(o, s);
  const byId = new Map(frame.subjects.map((s) => [s.id, s]));
  const placed = new Set<string>();
  const unknown: string[] = [];
  const twice: string[] = [];
  const place = (o: string): void => {
    if (!urgent.has(o)) unknown.push(o);
    else if (placed.has(o)) twice.push(o);
    placed.add(o);
  };
  const held = (o: string): FrameSubject | undefined => {
    const s = owner.get(o);
    return s !== undefined && s.state !== "open" ? s : undefined;
  };
  const used = new Set<string>();
  for (const s of result.subjects) {
    if (s.id !== null) {
      const known = byId.get(s.id);
      if (known === undefined) throw new ForgeError(`done: the notebook result names a subject that was not given: ${s.id}`);
      if (used.has(s.id)) throw new ForgeError(`done: the notebook result holds the subject ${s.id} twice`);
      used.add(s.id);
      if (known.state !== "open") {
        // Retenu ou écarté par l'humain : à l'identique, rien de moins, et rien de plus qu'une observation en attente.
        if (subjectDigest(s) !== known.digest) throw new ForgeError(`done: the notebook result changes the subject ${s.id}, which the human ${known.state === "retained" ? "retained" : "dismissed"}: it is not yours to change or reopen`);
        const mine = new Set(s.observations);
        const lost = known.observations.filter((o) => !mine.has(o));
        if (lost.length > 0) throw new ForgeError(`done: the notebook result takes observations out of the subject ${s.id}, which the human ${known.state === "retained" ? "retained" : "dismissed"}: ${few(lost)}`);
        const moved = s.observations.filter((o) => !known.observations.includes(o) && !pending.has(o));
        if (moved.length > 0) throw new ForgeError(`done: the notebook result adds to the subject ${s.id}, which the human ${known.state === "retained" ? "retained" : "dismissed"}, what is not a pending observation: ${few(moved)}`);
      }
    }
    for (const o of s.observations) {
      place(o);
      // Une observation d'un sujet retenu ou écarté ne passe jamais dans un autre.
      const h = held(o);
      if (h !== undefined && h.id !== s.id) throw new ForgeError(`done: the notebook result moves ${o} out of the subject ${h.id}, which the human ${h.state === "retained" ? "retained" : "dismissed"}`);
    }
    const anyUrgent = s.observations.some((o) => urgent.get(o) === true);
    if (anyUrgent !== s.urgent) {
      throw new ForgeError(anyUrgent
        ? `done: the notebook result holds an urgent observation in a subject that is not urgent: ${s.id ?? s.title.slice(0, 80)}`
        : `done: the notebook result marks a subject urgent although none of its observations is: ${s.id ?? s.title.slice(0, 80)}`);
    }
  }
  for (const a of result.setAside) {
    place(a.observation);
    const h = held(a.observation);
    if (h !== undefined) throw new ForgeError(`done: the notebook result sets aside ${a.observation}, which is in the subject ${h.id} the human ${h.state === "retained" ? "retained" : "dismissed"}`);
    if (urgent.get(a.observation) === true) throw new ForgeError(`done: the notebook result sets aside an urgent observation (${a.observation}): only the human lifts an urgency`);
  }
  if (unknown.length > 0) throw new ForgeError(`done: the notebook result cites ${unknown.length} observation${list(unknown.length)} that ${unknown.length === 1 ? "does" : "do"} not exist or were not given: ${few(unknown)}`);
  if (twice.length > 0) throw new ForgeError(`done: the notebook result places ${twice.length} observation${list(twice.length)} more than once: ${few(twice)}`);
  // Chaque observation en attente, et chaque observation d'un sujet ouvert, a sa place.
  const mustPlace = [...pending, ...frame.subjects.filter((s) => s.state === "open").flatMap((s) => s.observations)];
  const missing = [...new Set(mustPlace)].filter((o) => !placed.has(o));
  if (missing.length > 0) throw new ForgeError(`done: the notebook result leaves out ${missing.length} observation${list(missing.length)}: ${few(missing)}; every pending observation goes in a subject or is set aside, exactly once`);
}

// Relire un sujet du disque : une valeur que seul l'orchestrateur a écrite, relue pourtant comme une donnée ; ce qui ne se lit
// pas est sauté (null). Les mêmes bornes que celles d'un résultat.
export function parseSubject(v: unknown): Subject | null {
  if (!isObj(v)) return null;
  try {
    const body = parseBody(v, "subject");
    const observations = ids(v.observations, "subject.observations", SUBJECT_OBSERVATIONS_MAX);
    if (!isEntryId(v.id) || typeof v.urgent !== "boolean" || !(SUBJECT_STATES as readonly unknown[]).includes(v.state) || typeof v.at !== "string" ||
      !(v.event === null || typeof v.event === "string")) return null;
    return { ...body, id: v.id, urgent: v.urgent, state: v.state as SubjectState, observations, at: v.at, event: v.event };
  } catch {
    return null;
  }
}

export function parseStoredSetAside(v: unknown): StoredSetAside | null {
  if (!isObj(v) || typeof v.at !== "string" || !(v.event === null || typeof v.event === "string")) return null;
  try {
    const [a] = parseConsolidationResult({ subjects: [], setAside: [{ observation: v.observation, reason: v.reason, ref: v.ref ?? null }] }).setAside;
    return a === undefined ? null : { ...a, at: v.at, event: v.event };
  } catch {
    return null;
  }
}
