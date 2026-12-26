// What the console's engine and a screen of the new console both name in the folder they talk through: the version, the engine's heartbeat
// file, the names of a request and of its answer, and two delays. One source: the engine (workstation/console/engine/spool.ts) and the screen
// (workstation/console/screen-next/engine/protocol.ts) both import it. The rest of the protocol is described in spool.ts.
export const V = 1;
export const ALIVE_FILE = "engine.alive";
export const reqFile = (id: string) => `req-${id}.json`;
export const resFile = (id: string) => `res-${id}.json`;
/** A heartbeat of the engine older than this is a dead engine. */
export const ALIVE_STALE_MS = 7_000;
/** How often a screen copy beats while it is open (the engine stops after 20 s without one). */
export const BEAT_MS = 2_000;
