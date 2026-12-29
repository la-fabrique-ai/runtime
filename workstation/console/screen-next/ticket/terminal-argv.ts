// The commands the console may open in a terminal, and nothing else: « Revue »'s `forge ship`, `forge ticket <id> accept` and `forge ticket <id> relaunch`, and the Project page's
// `forge project --host <alias>` (T-205.2: no ticket, no other word), and the Hosts page's (T-210.3): `forge update --host <alias>`, `forge install --host <alias>`, `forge remove --host <alias>`,
// `forge attach` and `forge install` (no host, no other word). The engine writes the argv
// (its own `forge`, the ticket's key, the host's alias); this file lets one through only when it is exactly that shape for the ticket and the host that are open. No text an agent wrote
// (a title, a description, a branch name) is ever a word of a command, and the console signs and pushes nothing: the terminal asks, and the human's key answers there.
export type DeliveryKind = "ship" | "accept" | "relaunch" | "project" | "update" | "install-host" | "remove-host" | "attach" | "install-new";

/** The kinds of the Hosts page: the first three name a host; the last two name none (the host given is not read). */
export const HOST_KINDS: readonly DeliveryKind[] = ["update", "install-host", "remove-host", "attach", "install-new"];
const NO_HOST: readonly DeliveryKind[] = ["attach", "install-new"];
/** The kinds whose terminal is shown again, never started a second time beside one that is alive (a second `forge update` or `forge ship` may be writing). Accept and relaunch start afresh. */
export const REUSED: readonly DeliveryKind[] = ["ship", "project", ...HOST_KINDS];

const TICKET = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/;
const HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** What follows the `forge` program, for a ticket and a host. */
const tail = (kind: DeliveryKind, ticket: string, host: string): string[] => {
  switch (kind) {
    case "project": return ["project", "--host", host];
    case "update": return ["update", "--host", host];
    case "install-host": return ["install", "--host", host];
    case "remove-host": return ["remove", "--host", host];
    case "attach": return ["attach"];
    case "install-new": return ["install"];
    case "ship": return ["ship", ticket, "--host", host];
    default: return ["ticket", ticket, kind, "--host", host];
  }
};

/** The argv as it may be run, or null: a ticket or a host that is not a plain key or alias, or an argv that is not exactly the one for this ticket and this host. */
export function terminalArgv(kind: DeliveryKind, argv: readonly string[] | undefined, ticket: string, host: string): string[] | null {
  // The commands of a host name no ticket (the one given is not read); « Ajouter un hôte » names no host either.
  const ofHost = kind === "project" || HOST_KINDS.includes(kind);
  if (argv === undefined || (!ofHost && !TICKET.test(ticket)) || (!NO_HOST.includes(kind) && !HOST.test(host))) return null;
  const want = tail(kind, ticket, host);
  if (argv.length !== want.length + 1 || typeof argv[0] !== "string" || argv[0] === "" || argv[0].includes("\n")) return null;
  return want.every((w, i) => argv[i + 1] === w) ? [...argv] : null;
}

/** The fixed scripts of the terminals: the argv is given as arguments, never joined into a shell line. A relaunch reads the human's instruction typed in the terminal (a line, then Ctrl-D). */
const SCRIPTS: Record<DeliveryKind, string> = {
  ship: '"$@"; exec "${SHELL:-/bin/sh}" -l',
  project: '"$@"; exec "${SHELL:-/bin/sh}" -l',
  update: '"$@"; exec "${SHELL:-/bin/sh}" -l',
  "install-host": '"$@"; exec "${SHELL:-/bin/sh}" -l',
  "remove-host": '"$@"; exec "${SHELL:-/bin/sh}" -l',
  attach: '"$@"; exec "${SHELL:-/bin/sh}" -l',
  "install-new": '"$@"; exec "${SHELL:-/bin/sh}" -l',
  accept: '"$@"; exec "${SHELL:-/bin/sh}" -l',
  relaunch: 'echo "Dites ce que vous voulez voir essayer, puis Ctrl-D."; cat | "$@"; exec "${SHELL:-/bin/sh}" -l',
};

/** The `hc` arguments that start the command in a terminal of this machine, from `cwd`. */
export function terminalStart(kind: DeliveryKind, argv: readonly string[], cwd: string): string[] {
  return ["run", "--json", "--bg", "--no-parent", "--cwd", cwd, "--", "/bin/sh", "-c", SCRIPTS[kind], "sh", ...argv];
}
