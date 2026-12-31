// The sample states a capture can name: what shared.json can fix before the app starts, without a click.
// Each value is merged into shared.json by install-sample.ts.
export const STATES: Record<string, Record<string, unknown>> = {
  // The Issues page: the sample tickets listed (the page the console falls back to).
  issues: { "console.start": "" },
  // The new console (its layout, « À vous »): a page of its own, reachable with no click. A ticket's page still needs one.
  next: { layout: "console-next", "console.start": "" },
  // The start the real console opens on: Pilot's page, waiting for a Pilot terminal the test console does not have.
  start: { "console.start": "pilot" },
};

// The new console (screen-next/): its layout, on the page « Tickets » (the shared key `next.page`), and with the Pilot's panel open (beside it from 1360 px, over it under: the capture is taken at the width of its virtual screen).
STATES["next-tickets"] = { layout: "console-next", "next.page": "tickets" };
STATES["next-tickets-pilot"] = { layout: "console-next", "next.page": "tickets", "next.pilotPanel": { open: true, host: "sample", ticket: null } };

// The page « Briefs » of the new console (T-196): the sample folder compared with the sample host, and the briefs the host holds. Reached with no click (`next.page`).
STATES["next-briefs"] = { layout: "console-next", "next.page": "briefs" };
STATES["next-pilot"] = { layout: "console-next", "next.page": "pilot" };

// The page of a deposited brief (T-197): the folder « exports » of the sample set, opened with no click (`next.page` holds `brief:<set>/<entry>`).
STATES["next-brief"] = { layout: "console-next", "next.page": "brief:notes/exports" };
// The new console on the Project page (T-205.3): the sample project, read only.
STATES["next-project"] = { layout: "console-next", "next.page": "project" };

// The page « Équipe » (the shared key `next.page`): the cards of the sample team, one set aside. Reached with no click.
STATES["next-team"] = { layout: "console-next", "next.page": "team" };
STATES["next-team-deps"] = { layout: "console-next", "next.page": "team", "next.teamView": "dependencies" };

// The page « Carnet » (T-212.3): the sample notebook, opened with no click (`next.page`). The subject opened and the other tabs need a click.
STATES["next-notebook"] = { layout: "console-next", "next.page": "notebook" };

// The page « Hôtes » (T-210.3): the three sample hosts (answering and behind, a Lima VM that does not answer, one whose connection is closed) and this machine. Reached with no click.
STATES["next-hosts"] = { layout: "console-next", "next.page": "hosts" };

// The page of a brief without ticket and the states of the request « Créer les tickets » (T-214.4), one per brief of the sample set: ideas (the button), search (queued), alerts (running),
// invoices (ended with no ticket), refunds (tickets made), legacy (host too old). Reached with no click.
for (const name of ["ideas", "search", "alerts", "invoices", "refunds", "legacy"]) STATES[`next-brief-${name}`] = { layout: "console-next", "next.page": `brief:notes/${name}.md` };

// The page of a ticket, one state per tab, opened with no click (`next.openAt`, read once at the start). T-150 is the ticket that puts the screens to the test (stress-ticket.ts):
// a title that does not fit, counts of three digits, an agent's text of several lines with a command, a question with a long context. The others show what T-150 cannot:
// a ticket with nothing to list (T-3, the empty tabs), a held QA (T-40), the walkthrough and the captures of a QA that passed (T-2), pull requests (T-7), a plan to approve (T-5).
const ticketAt = (ticket: string, tab: string) => ({ layout: "console-next", "next.openAt": { ticket, tab } });
STATES["next-ticket-follow"] = ticketAt("T-150", "follow");
STATES["next-ticket-need"] = ticketAt("T-150", "need");
STATES["next-ticket-questions"] = ticketAt("T-150", "questions");
STATES["next-ticket-spec"] = ticketAt("T-150", "spec");
STATES["next-ticket-plan"] = ticketAt("T-150", "plan");
STATES["next-ticket-development"] = ticketAt("T-150", "development");
STATES["next-ticket-qa"] = ticketAt("T-150", "qa");
STATES["next-ticket-review"] = ticketAt("T-150", "review");
STATES["next-ticket-pull-request"] = ticketAt("T-150", "pull-request");
STATES["next-ticket-empty-follow"] = ticketAt("T-3", "follow");
STATES["next-ticket-empty-development"] = ticketAt("T-3", "development");
STATES["next-ticket-plan-approve"] = ticketAt("T-5", "plan");
STATES["next-ticket-qa-held"] = ticketAt("T-40", "qa");
STATES["next-ticket-qa-passed"] = ticketAt("T-2", "qa");
STATES["next-ticket-review-walkthrough"] = ticketAt("T-2", "review");
STATES["next-ticket-pull-request-open"] = ticketAt("T-7", "pull-request");

// T-258: the Pilot's panel open on T-48 (the ticket of the long sub-task titles) and its tab « Suivi » open with no click (`next.openAt`). `next-follow` has the panel shut.
const FOLLOW = { layout: "console-next", "next.openAt": { ticket: "T-48", tab: "follow" } };
const PANEL = (ticket: string | null) => ({ "next.pilotPanel": { open: true, host: "sample", ticket } });
STATES["next-follow-pilot"] = { ...FOLLOW, ...PANEL("T-48") };
STATES["next-follow"] = { ...FOLLOW };
// The other tabs of T-48 with the panel open: `next-tab-<tab>-pilot`.
for (const tab of ["need", "questions", "spec", "plan", "development", "qa", "review"]) STATES[`next-tab-${tab}-pilot`] = { layout: "console-next", "next.openAt": { ticket: "T-48", tab }, ...PANEL("T-48") };
// The other pages with the panel open: `next-page-<page>-pilot` (the pages that draw it).
for (const page of ["you", "tickets", "team", "notebook", "briefs", "pilot", "project", "hosts"]) STATES[`next-page-${page}-pilot`] = { layout: "console-next", "next.page": page, ...PANEL(null) };
