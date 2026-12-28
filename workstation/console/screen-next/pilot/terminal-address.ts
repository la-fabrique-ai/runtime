// Where the terminal of the Pilot's session is in Herdr's `terminals()`: the terminal named `agent` of the machine `<host>-control`. The machine's
// name comes from the host's alias alone (the control container `agent-control` of host `h` is the machine `h-control`, as the engine's
// `machineName` says), so the page needs no mission read to find it. No Herdr in it: the list is handed in.
export const PILOT_TERMINAL_NAME = "agent";

/** The terminals as Herdr lists them, reduced to what is read here. */
export type TerminalLine = Record<string, unknown>;

export const pilotMachine = (host: string): string => `${host}-control`;

/** The address of the live terminal of the Pilot on `host`; nothing when there is none, or when the only ones are finished (a finished terminal is no session). */
export function pilotTerminalAddress(list: readonly TerminalLine[], host: string | null): string | null {
  if (host === null || host === "") return null;
  const prefix = `${pilotMachine(host)}/`;
  const live = list.filter((t) => typeof t.address === "string" && t.address.startsWith(prefix) && t.name === PILOT_TERMINAL_NAME && t.state === "live");
  // A restarted session leaves several (t1, t2, t3): the last live one.
  const found = live.at(-1)?.address;
  return typeof found === "string" ? found : null;
}

/** Whether a terminal of the Pilot exists on `host` and is finished (nothing live): the host's reading may be older than the terminal. */
export function pilotTerminalFinished(list: readonly TerminalLine[], host: string | null): boolean {
  if (host === null || host === "" || pilotTerminalAddress(list, host) !== null) return false;
  const prefix = `${pilotMachine(host)}/`;
  return list.some((t) => typeof t.address === "string" && t.address.startsWith(prefix) && t.name === PILOT_TERMINAL_NAME && t.state === "finished");
}
