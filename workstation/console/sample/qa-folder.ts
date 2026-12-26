// The QA's folder of the sample tickets (T-180.1): a dossier, a walkthrough, two rounds and the review report of T-2 (a QA that passed at its second round), and the rounds
// of T-10 (held after refusals), in the shapes `ticket.read` gives. Neutral, invented: no name, no address.
const COMMIT = "4af1c2e9d0b3a7c5e8f61a2b3c4d5e6f70819a2b";
const EARLIER = "9be07f13c2d4a5b6c7d8e9f0a1b2c3d4e5f60718";

export const T2_FOLDER = {
  lastQa: "ok",
  qa: [
    { verdict: "ko", event: 11, outcome: "fixes", at: "2026-01-02T08:10:00Z", subtask: null, ran: ["Exported a report and opened it"],
      defects: [{ subtask: "T-2.1", text: "An entry with a comma in its name breaks the line in two." }, { subtask: "T-2.2", text: "The download button is shown to a person who may not export." }], fixes: ["T-2.3"] },
    { verdict: "ok", event: 14, outcome: "to human review", at: "2026-01-02T09:30:00Z", subtask: null, ran: ["Exported a report, with and without a comma", "Checked the button for a person who may not export"], defects: [], fixes: [] },
  ],
  dossier: {
    summary: "The report is written as a file with named columns, separated by semicolons, readable in a spreadsheet. The button on the list page triggers it; the right to export is checked on the server.",
    humanTests: [
      { run: "Open an export in your spreadsheet.", expect: "the columns are named and the accents display." },
      { run: "Export an entry whose name has a semicolon.", expect: "the name fits in one cell." },
    ],
    deliveryNotes: [{ kind: "variable", text: "One more setting to set at deployment: EXPORT_MAX_ROWS (50,000 by default)." }],
    frameGap: "Nothing.",
    written: { humanTests: COMMIT, summary: COMMIT },
  },
  tour: { commit: COMMIT, complete: true, sensitivity: "normal", subtasks: { "T-2.1": "normal", "T-2.2": "low" },
    steps: [
      { title: "The file is written", text: "One line per entry.", sensitivity: "normal", reason: "A new file format.", files: [{ path: "src/export/write.ts" }, { path: "src/export/columns.ts" }], subtasks: ["T-2.1"] },
      { title: "The button", text: "A button on the list.", sensitivity: "low", reason: "Display only.", files: [{ path: "src/list/button.ts" }], subtasks: ["T-2.2"] },
    ] },
  reviewReport: { id: "c1", at: "2026-01-02T09:40:00Z", text: [
    "[forge review] T-2", "", "## Needs your attention", "",
    "- A value that starts with = is not neutralised: a spreadsheet would run it. Outside the spec; set aside in the notebook.",
    "- Not tried: an export of more than 50,000 entries.", "", "## What was done", "", "Nothing was reported.", "", "## What was verified", "", "Nothing was reported.", ""].join("\n") },
  prProposals: [
    { subtask: "T-2.1", title: "feat: the file is written with named columns", body: "Writes the report as a file, one line per entry.\n\nTests: the writer.", comment: "c2", at: "2026-01-02T09:41:00Z" },
    { subtask: "T-2.2", title: "feat: the download button of the list page", body: "A button on the list page.", comment: "c3", at: "2026-01-02T09:41:00Z" },
  ],
};

export const T10_FOLDER = {
  held: true, lastQa: "ko", heldReason: "two-kos",
  qa: [
    { verdict: "ko", event: 21, outcome: "fixes", at: "2026-01-02T07:10:00Z", subtask: null, ran: [], defects: [{ subtask: "T-10.1", text: "The cart empties when the page is reloaded." }], fixes: ["T-10.3"] },
    { verdict: "ko", event: 24, outcome: "held for the human", at: "2026-01-02T08:20:00Z", subtask: null, ran: [], defects: [{ subtask: "T-10.2", text: "The total ignores the discount.", security: true }], fixes: [] },
  ],
  lastRound: {
    last: { event: 24, commit: COMMIT, defects: [{ subtask: "T-10.2", text: "The total ignores the discount.", security: true }], omitted: 0 },
    earlier: [{ event: 21, commit: EARLIER, defects: [{ subtask: "T-10.1", text: "The cart empties when the page is reloaded.", fixDelivered: ["T-10.3"] }], omitted: 0 }],
  },
};
