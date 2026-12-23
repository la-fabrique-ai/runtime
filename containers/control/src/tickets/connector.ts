import type {
  ChainStamp,
  ChangeStamp,
  Comment,
  CommentKind,
  Mission,
  PassStamp,
  MissionFile,
  Preparation,
  PreparationPhase,
  Problem,
  Repo,
  Request,
  Revision,
  RevisionFile,
  Run,
  RunKind,
  RunOutcome,
  Subtask,
  SubtaskKind,
  SplitItem,
  SubtaskStatus,
  QuestionType,
  Ticket,
  TicketOptions,
  TicketStatus,
} from "../../../../shared/src/ticket/model.ts";

// Le connecteur : tout ce que la forge lit ou écrit dans un gestionnaire de
// tickets. Chaque méthode prend un objet et renvoie une promesse.
export interface Connector {
  // Triés par priorité (1 à 4, puis 0), puis par numéro d'identifiant.
  listTickets(a: { status?: TicketStatus[] }): Promise<{ tickets: Ticket[]; problems: Problem[] }>;
  getTicket(a: { id: string }): Promise<Ticket>;
  // Triées par `rank`.
  listSubtasks(a: { ticket: string }): Promise<Subtask[]>;
  // `open: true` : seulement les demandes sans réponse.
  listRequests(a: { ticket: string; open?: boolean }): Promise<Request[]>;
  // Les commentaires d'id supérieur à `after`, du plus ancien au plus récent.
  listComments(a: { ticket: string; after?: string }): Promise<{ comments: Comment[]; cursor: string | null }>;
  readMission(a: { ticket: string }): Promise<Mission>;
  // Les passages du ticket, par id (#240, lot 3).
  listRuns(a: { ticket: string }): Promise<Run[]>;

  createTicket(a: {
    title: string;
    description: string;
    priority?: 0 | 1 | 2 | 3 | 4;
    repositories: Repo[];
    // L'identifiant du geste d'un écran et le nom donné (décision 96).
    gesture?: string | null;
    by?: string | null;
  }): Promise<Ticket>;
  setTicketStatus(a: { id: string; status: TicketStatus }): Promise<Ticket>;
  // Facultative (spec T-15) : la priorité d'un ticket change après sa création, de
  // 0 (aucune) à 4 ; le ticket rendu porte la nouvelle. Un adaptateur qui ne la
  // connaît pas répond `unknown op` : l'appelant refuse le geste, et dit où
  // changer la priorité. `undefined` rendu par le client = l'adaptateur ne l'a pas.
  setTicketPriority?(a: { id: string; priority: 0 | 1 | 2 | 3 | 4 }): Promise<Ticket>;
  createSubtask(a: {
    ticket: string;
    repository: string;
    position: number;
    rank: number;
    kind: SubtaskKind;
    fixes?: string;
    // Une ligne (#240, lot 3).
    title: string;
    text: string;
  }): Promise<Subtask>;
  setSubtaskStatus(a: { id: string; status: SubtaskStatus; reason?: "rebase" }): Promise<Subtask>;
  // Facultative (T-146) : le titre et le texte d'une sous-tâche refaite par une version du plan approuvée. Un adaptateur qui ne la
  // connaît pas refuse l'approbation d'une version qui refait une sous-tâche (jamais ignorée en silence) ; le reste du sort s'applique.
  setSubtaskText?(a: { id: string; title: string; text: string }): Promise<Subtask>;
  setSubtaskLinks(a: { id: string; branch?: string; pr?: string }): Promise<Subtask>;
  // Sans `subtask`, une question du Pilote sur le ticket ; `context`, une ligne (#240, lot 4).
  openRequest(a: { ticket: string; subtask?: string | null; text: string; recommended?: string; context?: string | null;
    // Facultatif (T-133) : le type de la question ; un adaptateur qui ne le garde pas la rend sans type.
    type?: QuestionType }): Promise<Request>;
  // La demande d'un développeur se répond une fois ; une question du Pilote (sans
  // sous-tâche) prend une nouvelle réponse qui remplace l'ancienne. `by` : une étiquette.
  answerRequest(a: { ticket: string; id: string; text: string; by?: string | null }): Promise<Request>;
  // `subtask` : une sous-tâche du ticket ; absente, le commentaire parle du ticket entier.
  // `gesture` et `by` : l'identifiant et le nom qu'un écran a donnés (#240, lot 4).
  addComment(a: {
    ticket: string; author: string; kind: CommentKind; subtask?: string | null; text: string; gesture?: string | null; by?: string | null;
  }): Promise<Comment>;
  // Un passage s'ouvre à l'assign accepté et se ferme une fois, à sa fin (#240, lot 3).
  openRun(a: { ticket: string; subtask: string; executor: string; kind: RunKind }): Promise<Run>;
  closeRun(a: { ticket: string; id: string; outcome: RunOutcome }): Promise<Run>;
  writeMission(a: { ticket: string; file: MissionFile; text: string }): Promise<Mission>;
  // La préparation d'un ticket sur un écran (#240, lot 4) : null pour un ticket
  // préparé dans le terminal. Le premier appel la crée, avec sa phase ; le
  // gestionnaire date `at` quand la phase change, et chaque booléen vrai
  // (`interviewEnded: false` efface sa date).
  getPreparation(a: { ticket: string }): Promise<Preparation | null>;
  setPreparation(a: {
    ticket: string; phase?: PreparationPhase; openedBy?: string | null; interviewEnded?: boolean; pilotRead?: boolean; pilotWrote?: boolean;
  }): Promise<Preparation>;
  // Les versions de la spec (`text`) et du découpage (`items`), numérotées par
  // fichier par le gestionnaire ; une version s'approuve une fois.
  addRevision(a: { ticket: string; file: RevisionFile; text?: string; items?: SplitItem[]; note: string }): Promise<Revision>;
  listRevisions(a: { ticket: string }): Promise<Revision[]>;
  // `optionBy` (facultatif, T-133) : qui avait coché l'option, quand `by` est le nom réservé d'une approbation
  // automatique ; un adaptateur qui ne le garde pas ne perd que cette ligne de la lecture.
  approveRevision(a: { ticket: string; file: RevisionFile; revision: number; by?: string | null; optionBy?: string | null }): Promise<Revision>;
  // Facultative (spec des briefs, §6.4) : le Pilote a écrit un brief, son texte
  // est donné au connecteur, qui en fait ce qu'il veut. La base Markdown ne la
  // définit pas : le dossier des briefs tient déjà le fichier.
  briefWritten?(a: { set: string; path: string; text: string }): Promise<void>;
  // Facultative (T-12) : la liste complète des tickets que `id` attend (`dependsOn` du
  // Ticket), qui remplace l'ancienne. Un adaptateur qui ne la connaît pas ne donne
  // pas `dependsOn` : aucun ticket n'y attend rien, et poser une attente y est refusé.
  setTicketDependsOn?(a: { id: string; dependsOn: string[] }): Promise<Ticket>;
  // Facultative (T-134) : l'option « enchaîner » d'un ticket, posée (`chain` : qui, quand) ou retirée (`null`). Un
  // adaptateur qui ne la connaît pas ne donne pas `chain` : l'option n'y est jamais cochée, forge fait comme par défaut
  // (un ticket qui part du travail d'un autre attend sa livraison), et la poser y est refusé.
  setTicketChain?(a: { id: string; chain: ChainStamp | null }): Promise<Ticket>;
  // Facultative (T-134) : la marque « faire passer maintenant » d'un ticket, posée (`pass` : qui, quand, et la mission que le
  // geste a interrompue pour lui) ou retirée (`null`). Un adaptateur qui ne la connaît pas ne donne pas `pass` : aucun ticket
  // n'y est marqué, la file suit son ordre par rang, et le geste y est refusé (jamais ignoré en silence).
  setTicketPass?(a: { id: string; pass: PassStamp | null }): Promise<Ticket>;
  // Facultative (T-145) : la pause d'un ticket, posée (`parked` : qui, quand) ou retirée (`null`). Un adaptateur qui ne la
  // connaît pas ne donne pas `parked` : aucun ticket n'y est en pause, et le geste y est refusé (jamais ignoré en silence).
  setTicketParked?(a: { id: string; parked: ChainStamp | null }): Promise<Ticket>;
  // Facultative (T-146) : le changement ouvert d'un ticket parti, posé (`changing` : qui, quand, le fichier et sa version) ou
  // retiré (`null`). Un adaptateur qui ne la connaît pas ne donne pas `changing` : aucun ticket n'y a de changement ouvert, et
  // la demande de changement après le départ y est refusée (jamais ignorée en silence).
  setTicketChanging?(a: { id: string; changing: ChangeStamp | null }): Promise<Ticket>;
  // Facultative (T-146) : le ticket annulé que `id` reprend, posé (le numéro de l'ancien) ou retiré (`null`). Un adaptateur qui ne la
  // connaît pas ne donne pas `resumes` : aucun ticket n'y en reprend un, et reprendre un ticket annulé y est refusé avant de créer quoi que
  // ce soit (jamais ignoré en silence).
  setTicketResumes?(a: { id: string; resumes: string | null }): Promise<Ticket>;
  // Facultative (T-133) : les options cochées d'un ticket (approuver la spec, approuver le plan, lancer), la liste
  // complète qui remplace l'ancienne. Un adaptateur qui ne la connaît pas ne donne pas `options` : aucune option n'y
  // est cochée, forge fait comme avant (rien ne s'approuve ni ne se lance seul), et cocher une option y est refusé.
  setTicketOptions?(a: { id: string; options: TicketOptions }): Promise<Ticket>;
}
