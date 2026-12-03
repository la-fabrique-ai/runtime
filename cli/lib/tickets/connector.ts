import type {
  Comment,
  CommentKind,
  Mission,
  MissionFile,
  Problem,
  Repo,
  Request,
  Run,
  RunKind,
  RunOutcome,
  Subtask,
  SubtaskKind,
  SubtaskStatus,
  Ticket,
  TicketStatus,
} from "./model.ts";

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
  }): Promise<Ticket>;
  setTicketStatus(a: { id: string; status: TicketStatus }): Promise<Ticket>;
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
  setSubtaskLinks(a: { id: string; branch?: string; pr?: string }): Promise<Subtask>;
  openRequest(a: { ticket: string; subtask: string; text: string; recommended?: string }): Promise<Request>;
  answerRequest(a: { ticket: string; id: string; text: string }): Promise<Request>;
  // `subtask` : une sous-tâche du ticket ; absente, le commentaire parle du ticket entier.
  addComment(a: { ticket: string; author: string; kind: CommentKind; subtask?: string | null; text: string }): Promise<Comment>;
  // Un passage s'ouvre à l'assign accepté et se ferme une fois, à sa fin (#240, lot 3).
  openRun(a: { ticket: string; subtask: string; executor: string; kind: RunKind }): Promise<Run>;
  closeRun(a: { ticket: string; id: string; outcome: RunOutcome }): Promise<Run>;
  writeMission(a: { ticket: string; file: MissionFile; text: string }): Promise<Mission>;
  // Facultative (spec des briefs, §6.4) : le Pilote a écrit un brief, son texte
  // est donné au connecteur, qui en fait ce qu'il veut. La base Markdown ne la
  // définit pas : le dossier des briefs tient déjà le fichier.
  briefWritten?(a: { set: string; path: string; text: string }): Promise<void>;
}
