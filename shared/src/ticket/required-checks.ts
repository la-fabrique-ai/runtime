// Les vérifications exigées d'un ticket (#380) : ce que la spec liste dans sa
// section « Vérifications exigées », ce que les comptes rendus disent faire, et
// ce que l'humain dispense ou garde. Fonctions pures, lues par l'orchestrateur
// (le passage en human-review) et par les lectures (ce qu'il reste à l'humain).
//
// Dans la spec, une ligne par vérification :
//   - V<n> [équipe|QA|humain] <la vérification>   (humain : ` — à essayer : <quoi>`)
// Dans un compte rendu, une ligne par vérification dont le rédacteur a la charge :
//   - V<n>: faite | <commande> | <résultat> | <commit>
// La lecture tolère la forme (puce `-`, `*` ou aucune, gras, accents graves, « faite » ou
// « done » facultatif, texte après le commit) et reste exigeante sur le fond. Une ligne sans
// commande, résultat ou commit (7 à 40 hexadécimaux) ne compte pas ; une ligne qui commence
// par `V<n>:` sans se lire est un problème de forme (`doneLineIssues`), jamais un silence. Sans section dans
// la spec, rien n'est exigé : un ticket d'avant passe comme avant.
import type { Comment, Request, Run } from "./model.ts";
import { VERDICT_AUTHOR, VERDICT_LINE } from "./verdicts.ts";

export type Who = "équipe" | "QA" | "humain";
export type RequiredCheck = { id: string; who: Who; text: string };

// La lecture tolère ce qui ne change pas le sens : la casse, les accents (`equipe`),
// le gras (`**V1**`, `**[QA]**`), `V1:` ou `V1.`, des parenthèses pour les crochets,
// la puce numérotée, un titre qui continue (`Vérifications exigées (par qui)`).
// Ce qui lui ressemble sans se lire est un problème (`requiredChecksIssues`), jamais un silence.
const HEADING = /^#{1,6}\s/;
const strip = (s: string): string => s.replace(/\*\*|__|`/g, "").trim();
const fold = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const SECTION_TITLE = /^(?:verifications?\s+(?:exigees?|requises?)|required\s+checks?)(?:\s*[:(\-–—].*)?$/;
// Un titre voisin commence par le nom de la section (ou une variante) et reste court :
// une phrase qui contient ces mots (« Pourquoi une vérification exigée ? ») n'en est pas un.
const LOOKS_LIKE_TITLE = /^(?:(?:les?|des?|d')\s*)?(?:verifications?\s+(?:exig|requis|obligat|a\s+faire|necessaires?)|required\s+(?:check|verif)|(?:checks?|verifications?)\s+required)/;
const NEIGHBOUR_MAX_WORDS = 6;
const looksLikeTitle = (title: string): boolean => title.split(/\s+/).length <= NEIGHBOUR_MAX_WORDS && LOOKS_LIKE_TITLE.test(title);
const BULLET = /^(?:[-*+]|[0-9]+[.)])\s+/;
const SPEC_LINE = /^(V[1-9][0-9]{0,3})\s*[.:)]?\s*[\[(]\s*([^\])\s]+)\s*[\])]\s*(.*)$/i;
// Le format s'écrit aussi en anglais (équipe/team, humain/human, faite/done) : la langue des dépôts n'est pas fixée.
const WHO: Record<string, Who> = { equipe: "équipe", team: "équipe", qa: "QA", humain: "humain", human: "humain" };
// Une ligne `V<n>` hors puce (sans tiret, cellule de tableau, prose) : un rôle qui ne se lit pas.
const LOOSE_V = /^\|?\s*V[1-9][0-9]{0,3}\b/i;
// Une ligne de compte rendu : puce, `V<n>:`, « faite »/« done » facultatif, commande, résultat, commit, puis ce qu'on veut.
const DONE_LINE = /^(?:[-*]\s+)?(V[1-9][0-9]{0,3})[ \t]*:[ \t]*((?:faite|done)[ \t]*\|[ \t]*)?((?:[^|\s][^|\n]*)?)\|([^|\n]*)\|\s*([0-9a-f]{7,40})(?![0-9a-z])/i;
// Ce qui commence comme une ligne de compte rendu : `V<n>:` après la puce et le gras.
const DONE_START = /^(?:[-*]\s+)?(V[1-9][0-9]{0,3})\s*:/i;
// Une ligne plus longue n'est pas lue (l'orchestrateur relit tous les comptes rendus à chaque tick) : problème de forme.
const DONE_LINE_MAX = 2000;
// Un résultat qui dit l'échec (« 2 fail », « rouge », « KO ») ; « 0 fail », « no failure » n'en sont pas.
const FAILURE = /\b(?:fail(?:ed|ing|ures?|s)?|errors?|ko|red|[ée]chou\w*|[ée]checs?|rouges?)\b/i;
const NO_FAILURE = /\b(?:0|no|zero|sans|aucune?)\s+(?:fail(?:ed|ing|ures?|s)?|errors?|[ée]checs?|[ée]chou\w*|rouges?)\b/gi;
const FILLER = /^(?:faite|done)$/i;
// Un mot d'état d'échec en tête de ligne : une ligne qui dit l'échec ne prouve rien (`V1: ko | npm test | abc1234`).
const FAILED = /^(?:ko|fail(?:ed|ure)?|echec|échec)$/i;
// Un mot d'état « jamais lancée » en tête du champ d'état (le premier champ, accents et casse ignorés), suivi de rien,
// d'un blanc, d'une ponctuation ou d'une parenthèse (« not run (no KVM) », « skipped, no KVM »), pas d'un autre mot (« not run.sh ») : l'agent
// dit qu'il n'a pas pu lancer la vérification. Ce n'est pas une faute de forme (rien ne revient à l'auteur) : la
// ligne ne compte pas, et `notRunIn` en donne la raison. Le champ entier, jamais un mot libre du résultat (« 12 skipped »).
const NOT_RUN = /^(?:not\s+run|skipped|n\/a|non\s+lancee|pas\s+lancee|non\s+faite|pas\s+faite|not\s+done)(?=$|[\s,;:!(\[—–]|\.(?:\s|$))/;

const titleOf = (line: string): string | null => (HEADING.test(line) ? fold(strip(line.replace(/^#+/, ""))) : null);
const levelOf = (line: string): number => /^#+/.exec(line.trim())?.[0].length ?? 0;
const isSection = (line: string): boolean => SECTION_TITLE.test(titleOf(line.trim()) ?? "\0");

function specLine(line: string): RequiredCheck | null {
  const t = strip(line.trim());
  const m = SPEC_LINE.exec(t.replace(BULLET, "").trim());
  const who = m === null ? undefined : WHO[fold(m[2]!)];
  if (!m || who === undefined || !BULLET.test(t)) return null;
  return { id: m[1]!.toUpperCase(), who, text: m[3]!.trim() };
}

// Les vérifications exigées de la spec, dans l'ordre ; vide sans section.
export function requiredChecks(spec: string | null): RequiredCheck[] {
  if (spec === null) return [];
  const out: RequiredCheck[] = [];
  let inside = false;
  let level = 0;
  for (const line of spec.split(/\r?\n/)) {
    if (isSection(line)) { inside = true; level = levelOf(line); continue; }
    if (inside && HEADING.test(line) && levelOf(line) <= level) inside = false;
    if (inside && HEADING.test(line)) continue;
    if (!inside) continue;
    const m = specLine(line);
    if (m && !out.some((c) => c.id === m.id)) out.push(m);
  }
  return out;
}

// Ce qui ressemble à la liste sans se lire : un titre voisin, une puce de la section
// qui n'est pas une vérification, des lignes `V<n> [qui]` sans section. Une ligne
// par défaut, que le Pilote voit à la préparation (write-mission, approve de la spec).
export function requiredChecksIssues(spec: string | null): string[] {
  if (spec === null) return [];
  const out: string[] = [];
  let inside = false;
  let sections = 0;
  const stray: string[] = [];
  const seen = new Set<string>();
  let level = 0;
  let read = 0;
  for (const [i, line] of spec.split(/\r?\n/).entries()) {
    const title = titleOf(line.trim());
    if (title !== null) {
      if (inside && levelOf(line) > level && !isSection(line)) continue;
      inside = isSection(line);
      if (inside) { sections++; level = levelOf(line); }
      else if (looksLikeTitle(title)) out.push(`line ${i + 1}: the heading "${line.trim()}" looks like the required checks section but is not read: write exactly "## Vérifications exigées"`);
      continue;
    }
    const t = strip(line.trim());
    if (inside) {
      const c = specLine(line);
      if (c !== null && seen.has(c.id)) out.push(`line ${i + 1}: ${c.id} is listed twice: only the first is read`);
      if (c !== null) { seen.add(c.id); read++; }
      else if (!/^\s/.test(line) && !BULLET.test(t) && LOOSE_V.test(t)) out.push(`line ${i + 1}: "${line.trim()}" starts like a check but is not a bullet: write "- V<n> [équipe|QA|humain] <check>" (no table, no prose)`);
      if (!/^\s/.test(line) && BULLET.test(t) && c === null) out.push(`line ${i + 1}: "${line.trim()}" is in the required checks section but is not a check: write "- V<n> [équipe|QA|humain] <check>"`);
    } else if (specLine(line) !== null) stray.push(`line ${i + 1}`);
  }
  if (sections > 0 && read === 0) out.push('the required checks section reads no check: write one line "- V<n> [équipe|QA|humain] <check>" each, or remove the section');
  if (sections === 0 && stray.length > 0) out.push(`${stray.join(", ")}: check lines (V<n> [qui]) outside a "## Vérifications exigées" section: nothing is required until the section exists`);
  return out;
}

// Une ligne de compte rendu lue : l'identifiant, ou ce qui l'empêche de compter.
type DoneRead = { id: string; ok: true } | { id: string; ok: false; reason: string } | { id: string; ok: false; notRun: string };
function readDone(raw: string): DoneRead | null {
  const t = strip(raw);
  const start = DONE_START.exec(t);
  if (!start) return null;
  const id = start[1]!.toUpperCase();
  if (t.length > DONE_LINE_MAX) return { id, ok: false, reason: `the line is longer than ${DONE_LINE_MAX} characters: keep each check on one short line` };
  const rest = t.slice(start[0].length).split("|").map((f) => f.trim());
  const head = NOT_RUN.exec(fold(rest[0]!));
  if (head) {
    // ce qui suit le mot dans le premier champ (« (no KVM) ») est une partie de la raison
    const tail = fold(rest[0]!).slice(head[0].length).replace(/^[\s.,;:!—–-]+/, "");
    return { id, ok: false, notRun: [tail, ...rest.slice(1).filter((f) => !/^[0-9a-f]{7,40}$/i.test(f))].filter((f) => f !== "").join(" | ") };
  }
  const m = DONE_LINE.exec(t);
  if (m) {
    if (FILLER.test(m[3]!.trim()) || m[3]!.trim() === "") return { id, ok: false, reason: "no command" };
    if (m[2] === undefined && FAILED.test(m[3]!.trim())) return { id, ok: false, reason: "the line says the check failed: a failed check is not a done line" };
    if (m[4]!.trim() === "") return { id, ok: false, reason: "no result" };
    // Sans « faite » ni « done », un résultat qui dit l'échec ne vaut pas preuve : « faite » est ce qui affirme.
    if (m[2] === undefined && FAILURE.test(m[4]!.replace(NO_FAILURE, " "))) return { id, ok: false, reason: "the result reports a failure: a failed check is not done, fix it or say so; write `faite` only for a check that passed" };
    return { id, ok: true };
  }
  const fields = t.slice(start[0].length).split("|").map((f) => f.trim());
  if (fields.length < 3) return { id, ok: false, reason: "fields are not separated by `|`: write `V<n>: faite | <command> | <result> | <commit>`" };
  return { id, ok: false, reason: "no commit of 7 to 40 hexadecimal characters after the command and the result" };
}

// Les vérifications qu'un compte rendu dit faites, de la façon que le code lit.
export function doneIn(report: string): Set<string> {
  const out = new Set<string>();
  for (const line of report.split(/\r?\n/)) {
    const r = readDone(line.trim());
    if (r?.ok) out.add(r.id);
  }
  return out;
}

// Les vérifications qu'un compte rendu dit non lancées (`not run`, `skipped`, `n/a`, `non faite`…), avec ce qu'il en dit :
// pas une faute de forme, une vérification que l'agent n'a pas pu lancer.
export function notRunIn(report: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of report.split(/\r?\n/)) {
    const r = readDone(line.trim());
    if (r && "notRun" in r && !out.has(r.id)) out.set(r.id, r.notRun);
  }
  return out;
}

// Les lignes qui commencent par `V<n>:` et ne se lisent pas : la ligne et la raison.
// Un problème de forme revient à l'auteur du compte rendu, jamais à l'humain.
export type DoneLineIssue = { id: string; line: string; reason: string };
export function doneLineIssues(report: string): DoneLineIssue[] {
  const out: DoneLineIssue[] = [];
  for (const line of report.split(/\r?\n/)) {
    const r = readDone(line.trim());
    if (r && !r.ok && "reason" in r) out.push({ id: r.id, line: line.trim(), reason: r.reason });
  }
  return out;
}

// Les lignes `V<n>:` illisibles qui empêchent une vérification exigée de compter : celles de
// `missingChecks` qu'un compte rendu d'un exécuteur du ticket (même filtre que lui) mentionne sans
// qu'aucune ligne lisible la prouve. Elles reviennent à leur auteur (`comment` : l'id du commentaire),
// jamais à l'humain.
export type FormIssue = DoneLineIssue & { comment: string; author: string };
export function formIssues(spec: string | null, comments: Comment[], requests: Request[], runs: Run[]): FormIssue[] {
  const missing = new Set(missingChecks(spec, comments, requests, runs).map((c) => c.id));
  if (missing.size === 0) return [];
  const devs = new Set(runs.filter((r) => r.kind === "dev" || r.kind === "rebase").map((r) => r.executor));
  const qas = new Set(runs.filter((r) => r.kind === "qa").map((r) => r.executor));
  const out: FormIssue[] = [];
  for (const c of comments) {
    if (!((c.kind === "note" && devs.has(c.author)) || (c.kind === "qa-report" && (devs.has(c.author) || qas.has(c.author))))) continue;
    for (const i of doneLineIssues(c.text)) if (missing.has(i.id)) out.push({ ...i, comment: c.id, author: c.author });
  }
  return out;
}

// Les vérifications exigées qui manquent et qu'un compte rendu d'un exécuteur du ticket (même filtre que `formIssues`)
// dit non lancées : l'id et ce que l'agent en dit. Elles vont à l'humain (la question dit que l'agent n'a pas pu les
// lancer), jamais à leur auteur : ce n'est pas une faute de forme.
export function notRunChecks(spec: string | null, comments: Comment[], requests: Request[], runs: Run[]): Map<string, string> {
  const missing = new Set(missingChecks(spec, comments, requests, runs).map((c) => c.id));
  const out = new Map<string, string>();
  if (missing.size === 0) return out;
  const devs = new Set(runs.filter((r) => r.kind === "dev" || r.kind === "rebase").map((r) => r.executor));
  const qas = new Set(runs.filter((r) => r.kind === "qa").map((r) => r.executor));
  for (const c of comments) {
    if (!((c.kind === "note" && devs.has(c.author)) || (c.kind === "qa-report" && (devs.has(c.author) || qas.has(c.author))))) continue;
    for (const [id, why] of notRunIn(c.text)) if (missing.has(id) && !out.has(id)) out.set(id, why);
  }
  return out;
}

// La demande des vérifications est celle que l'orchestrateur ouvre : première
// ligne fixe ET `context` fixe, que ni un exécuteur (`forge-team ask` n'en
// donne pas) ni le Pilote n'écrivent. Le canal du Pilote refuse de la répondre.
export const CHECKS_CONTEXT = "required checks";
export const CHECKS_LINE = "[forge checks] Required checks not done:";
export const isChecksRequest = (r: Pick<Request, "text" | "context" | "subtask">): boolean => r.subtask !== null && r.context === CHECKS_CONTEXT && r.text.startsWith(CHECKS_LINE);

// Ce que l'humain dispense, dans la réponse à la demande des vérifications : une
// ligne `Dispense: V1, V2` (ou `Dispense: all`). Seule compte la réponse à cette
// demande, venue du canal de l'humain : toute autre demande est ignorée.
export function dispensedBy(requests: Request[]): { all: boolean; ids: Set<string> } {
  const ids = new Set<string>();
  let all = false;
  for (const r of requests) {
    if (r.answer == null || !isChecksRequest(r)) continue;
    for (const line of r.answer.split(/\r?\n/)) {
      const m = /^Dispense:\s*(.+?)\s*$/i.exec(line.trim());
      if (!m) continue;
      for (const w of m[1]!.split(/[\s,]+/)) {
        if (/^all$/i.test(w)) all = true;
        else if (/^V[1-9][0-9]{0,3}$/i.test(w)) ids.add(w.toUpperCase());
      }
    }
  }
  return { all, ids };
}

// Le dernier moment où le code que les preuves couvrent a changé : une mission de
// développement ou de rebase démarrée (un correctif compris), ou une pile renvoyée à un
// agent (`[forge rebase] …`) ; un replay par le programme, sans conflit, n'en est pas un. Tant qu'il n'y en a pas eu, une dispense donnée et une
// vérification prouvée par la QA restent acquises, d'un retour en QA à l'autre.
export type CodeChange = { at: number; why: string };
export function codeChange(comments: Comment[], runs: Run[]): CodeChange | null {
  let out: CodeChange | null = null;
  const take = (at: number, why: string) => { if (!Number.isNaN(at) && (out === null || at >= out.at)) out = { at, why }; };
  for (const r of runs) if (r.kind === "dev" || r.kind === "rebase") take(Date.parse(r.startedAt), `a ${r.kind} run of ${r.subtask} started`);
  for (const c of comments) {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const line = c.text.split("\n", 1)[0] ?? "";
    // Un replay par le programme, sans conflit, ne change pas le code du ticket : il n'annule rien.
    if (line.startsWith("[forge rebase]")) take(Date.parse(c.at), `the stack was replayed: ${line.slice(0, 120)}`);
  }
  return out;
}
const after = (at: string, from: number): boolean => Number.isNaN(from) || Date.parse(at) >= from;

// Les vérifications de l'équipe ou de la QA que rien ne dit faites ni dispensées.
// Celles de l'équipe : une ligne « faite » d'un compte rendu de développeur (une
// note d'un exécuteur) ou de la QA, depuis le dernier cycle de correctifs ; celles
// de la QA : ses comptes rendus écrits depuis que le code a changé (`codeChange`).
//
// La dispense vaut tant que le code qu'elle couvre n'a pas changé : un retour en QA
// sans changement de code (une demande répondue d'une autre façon, un passage en
// revue) ne repose pas la question ; un code changé la rend, et la demande dit pourquoi
// (`checksBack`). Une dispense partielle survit donc à la QA que relance une autre réponse.
//
// Qui prouve : une liste d'auteurs acceptés, tirée des runs du ticket. Pour l'équipe,
// l'exécuteur d'un run `dev` ou `rebase` ; pour la QA, celui d'un run `qa`. Ni
// l'orchestrateur, ni le Pilote, ni l'humain, ni un pair n'y figurent, par construction.
export function missingChecks(spec: string | null, comments: Comment[], requests: Request[], runs: Run[]): RequiredCheck[] {
  const by = (kinds: Run["kind"][]) => new Set(runs.filter((r) => kinds.includes(r.kind)).map((r) => r.executor));
  const devs = by(["dev", "rebase"]);
  const qas = by(["qa"]);
  const required = requiredChecks(spec).filter((c) => c.who !== "humain");
  if (required.length === 0) return [];
  const team = new Set<string>();
  // Un cycle de correctifs rouvre les vérifications de l'équipe : seules comptent
  // les lignes « faite » écrites après le dernier verdict `fixes`.
  // Un cycle de correctifs né d'une revue de l'humain (note `[forge fixes] created`
  // de l'orchestrateur) le rouvre de même : sans verdict `fixes`, une ancienne ligne
  // « faite » ne couvrirait pas le code corrigé.
  const fixed = comments.reduce((n, c, i) => {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") return n;
    const first = c.text.split("\n", 1)[0] ?? "";
    return (/: fixes$/.test(first) && VERDICT_LINE.test(first)) || first.startsWith("[forge fixes] created ") ? i : n;
  }, -1);
  for (const [i, c] of comments.entries()) {
    if (i < fixed) continue;
    // Seul le compte rendu d'un exécuteur d'une mission du ticket compte (la QA
    // en est une : son compte rendu prouve aussi les lignes de l'équipe qu'elle refait).
    if ((c.kind === "note" && devs.has(c.author)) || (c.kind === "qa-report" && (devs.has(c.author) || qas.has(c.author)))) for (const id of doneIn(c.text)) team.add(id);
  }
  const from = codeChange(comments, runs)?.at ?? NaN;
  const qaDone = new Set<string>();
  for (const c of comments) if (c.kind === "qa-report" && qas.has(c.author) && after(c.at, from)) for (const id of doneIn(c.text)) qaDone.add(id);
  const waived = dispensedBy(requests.filter((r) => after(r.answeredAt ?? r.at, from)));
  return required.filter((c) => !(c.who === "QA" ? qaDone : team).has(c.id) && !waived.all && !waived.ids.has(c.id));
}

// Ce qui revient à la QA parce que le code a changé depuis que la vérification était
// dispensée ou prouvée par la QA : `null` sans changement, ou quand rien de ce qui manque
// n'avait été acquis. La demande des vérifications le dit (« sinon dire pourquoi »).
export function checksBack(spec: string | null, comments: Comment[], requests: Request[], runs: Run[]): { ids: string[]; why: string } | null {
  const change = codeChange(comments, runs);
  if (change === null) return null;
  const qas = new Set(runs.filter((r) => r.kind === "qa").map((r) => r.executor));
  const earlier = new Set<string>();
  for (const c of comments) if (c.kind === "qa-report" && qas.has(c.author) && !after(c.at, change.at)) for (const id of doneIn(c.text)) earlier.add(id);
  const waived = dispensedBy(requests.filter((r) => !after(r.answeredAt ?? r.at, change.at)));
  const ids = missingChecks(spec, comments, requests, runs).filter((c) => earlier.has(c.id) || waived.all || waived.ids.has(c.id)).map((c) => c.id);
  return ids.length === 0 ? null : { ids, why: change.why };
}

// La note de l'orchestrateur qui ferme le cycle des vérifications, à l'entrée en human-review.
export const CLOSED_LINE = "[forge checks] closed";
export function closedAt(comments: Comment[]): number {
  const c = comments.filter((x) => x.author === VERDICT_AUTHOR && x.kind === "note" && x.text.split("\n", 1)[0] === CLOSED_LINE).at(-1);
  return c === undefined ? NaN : Date.parse(c.at);
}

// Les vérifications de l'équipe ou de la QA que l'humain a dispensées, une ligne
// chacune (`V1 [QA] texte`) : ce que `forge ship` lui rappelle avant de demander.
// Une dispense ne survit pas à un changement de code : seule compte une réponse
// donnée depuis le dernier (`codeChange`), comme pour `missingChecks`.
export function dispensedChecks(spec: string | null, comments: Comment[], requests: Request[], runs: Run[]): string[] {
  const from = codeChange(comments, runs)?.at ?? NaN;
  const waived = dispensedBy(requests.filter((r) => after(r.answeredAt ?? r.at, from)));
  return requiredChecks(spec).filter((c) => c.who !== "humain" && (waived.all || waived.ids.has(c.id))).map((c) => `${c.id} [${c.who}] ${c.text}`);
}

// La demande que l'orchestrateur ouvre : première ligne fixe, puis une ligne par manque,
// et, quand le code a changé depuis une dispense ou une preuve, pourquoi elles reviennent.
// `unreadable` : les ids dont une ligne existe mais ne se lit pas, revenue à son auteur sans effet ; les autres n'ont aucune ligne (pas tournée).
export function checksRequestText(missing: RequiredCheck[], back: { ids: string[]; why: string } | null = null, unreadable: ReadonlySet<string> = new Set(), notRun: ReadonlyMap<string, string> = new Map()): string {
  const ran = (id: string): string => { const why = notRun.get(id); return why === undefined ? "" : why === "" ? " (the agent could not run it)" : ` (the agent could not run it: ${why.replace(/\s+/g, " ").slice(0, 300)})`; };
  return `${CHECKS_LINE}\n${missing.map((c) => `- ${c.id} [${c.who}] ${c.text}${notRun.has(c.id) ? ran(c.id) : unreadable.has(c.id) ? " (its report line is unreadable, even after being sent back: not proved)" : " (could not run, or no report line names it)"}`).join("\n")}\n\n` +
    (back === null ? "" : `Back: ${back.ids.join(", ")} was dispensed or proved before the code changed (${back.why}), so it is asked again.\n\n`) +
    "Answer `Dispense: V1` (the ids, or `Dispense: all`) to go on without them; the dispense holds until an agent next runs a dev or rebase mission on the ticket (a replay by the program without conflict does not end it); any other answer runs the QA again with it.";
}

// Les preuves de l'humain : la note de l'orchestrateur à l'entrée en human-review,
// `[forge proofs] <n> left for the human`, puis une ligne par preuve.
const PROOFS_LINE = /^\[forge proofs\] (?:[1-9][0-9]* left for the human)$/;
export function humanProofs(spec: string | null): string[] {
  return requiredChecks(spec).filter((c) => c.who === "humain").map((c) => `${c.id}: ${c.text}`);
}
export function proofsNote(spec: string | null, skip: ReadonlySet<string> = new Set(), why: string | null = null): string | null {
  const mine = requiredChecks(spec).filter((c) => c.who === "humain" && !skip.has(c.id));
  if (mine.length === 0) return null;
  return `[forge proofs] ${mine.length} left for the human\n${mine.map((c) => `- ${c.id}: ${c.text}`).join("\n")}\n${why === null ? "" : `Back: ${why}\n`}`;
}

// Ce que l'entrée en human-review écrit des preuves de l'humain. Une preuve que le Pilote
// a notée faite reste faite tant que le code n'a pas changé depuis la dernière note : la
// note nouvelle ne liste que ce qui reste, sans rouvrir ce que l'humain a fait. Un code
// changé les rouvre toutes, et la note dit pourquoi. `note` null : rien à écrire (rejoué,
// ou rien ne change).
export function proofsPlan(spec: string | null, comments: Comment[], runs: Run[]): { note: string | null; why: string | null } {
  const idOf = (l: string) => l.split(":", 1)[0]!;
  let n = -1;
  comments.forEach((c, i) => { if (c.author === VERDICT_AUTHOR && c.kind === "note" && PROOFS_LINE.test(c.text.split("\n", 1)[0] ?? "")) n = i; });
  if (n < 0) return { note: proofsNote(spec), why: null };
  const last = comments[n]!;
  const before = last.text.split("\n").slice(1).filter((l) => l.startsWith("- ")).map((l) => idOf(l.slice(2)));
  const left = new Set(proofsLeft(comments).map(idOf));
  const resolved = before.filter((id) => !left.has(id));
  const change = codeChange(comments, runs);
  if (change !== null && change.at > Date.parse(last.at)) {
    const why = resolved.length === 0 ? null : `${resolved.join(", ")} was noted done before the code changed (${change.why}): it comes back`;
    return { note: proofsNote(spec, new Set(), why), why };
  }
  const expected = requiredChecks(spec).filter((c) => c.who === "humain" && !resolved.includes(c.id)).map((c) => c.id);
  const same = expected.length === left.size && expected.every((id) => left.has(id));
  return { note: same ? null : proofsNote(spec, new Set(resolved)), why: null };
}

// La trace d'une spec écrite qui retire une vérification exigée ou l'affaiblit
// (équipe ou QA vers humain, humain vers équipe ou QA, QA vers équipe) : forge ne refuse rien, il écrit au ticket une note
// `[forge checks] spec changed:` aux lignes nommées, que le compte rendu de
// relecture met en tête. Un texte réécrit sous le même identifiant se signale aussi. Un ajout ou un durcissement ne se signale pas.
export const SPEC_CHANGED_LINE = "[forge checks] spec changed:";
// Qui prouve, du plus exigeant au moins : un rôle qui descend d'un cran est un affaiblissement.
// `humain` vers `équipe` ou `QA` aussi : la preuve sort de la liste de l'humain, et la ligne `done` d'un exécuteur la satisfait.
const weaker = (from: Who, to: Who): boolean => (from !== "humain" && to === "humain") || (from === "humain" && to !== "humain") || (from === "QA" && to === "équipe");
export function weakenedChecks(before: string | null, after: string | null): string[] {
  const next = new Map(requiredChecks(after).map((c) => [c.id, c]));
  const out: string[] = [];
  for (const c of requiredChecks(before)) {
    const n = next.get(c.id);
    if (n === undefined) out.push(`${c.id} removed (was [${c.who}] ${c.text})`);
    else if (weaker(c.who, n.who)) out.push(`${c.id} weakened: [${c.who}] to [${n.who}] (${c.text})${c.text === n.text ? "" : ` (now ${n.text})`}`);
    else if (c.text !== n.text) out.push(`${c.id} reworded: (was ${c.text}) (now ${n.text})`);
  }
  return out;
}
export const specChangedNote = (lines: string[]): string => `${SPEC_CHANGED_LINE}\n${lines.map((l) => `- ${l}`).join("\n")}\n`;

// Ce que le Pilote écrit quand l'humain les dit faites ou abandonnées :
// `[forge proofs] done V3, V4`, `[forge proofs] abandoned all`. Auteur `pilot` seul.
const RESOLVE = /^\[forge proofs\] (?:done|abandoned) (all|V[1-9][0-9]{0,3}(?:, V[1-9][0-9]{0,3})*)$/;

// Les preuves qui restent à l'humain : celles de la dernière note, moins ce que
// le Pilote a écrit après elle. Une ligne chacune, `V<n>: <texte>`.
export function proofsLeft(comments: { author: string; kind: string; text: string }[]): string[] {
  let left: string[] = [];
  for (const c of comments) {
    if (c.author === VERDICT_AUTHOR && c.kind === "note" && PROOFS_LINE.test(c.text.split("\n", 1)[0] ?? "")) {
      left = c.text.split("\n").slice(1).filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
    } else if (c.author === "pilot" && c.kind === "note" && left.length > 0) {
      for (const line of c.text.split(/\r?\n/)) {
        const m = RESOLVE.exec(line.trim());
        if (!m) continue;
        const ids = m[1] === "all" ? null : m[1]!.split(", ");
        left = ids === null ? [] : left.filter((l) => !ids.includes(l.split(":", 1)[0]!));
      }
    }
  }
  return left;
}
