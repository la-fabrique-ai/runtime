// The files the engine and a screen talk through, as the new console writes them. engine/spool.ts of the engine says the names, the shapes
// and the delays; a module cannot import it (it would not exist next to the installed file), so they are written here a second time, and
// tests/console-next-engine-link.test.ts reads both and compares them. Change one, change the other.
export const V = 1;
export const ALIVE_FILE = "engine.alive";
export const reqFile = (id: string) => `req-${id}.json`;
export const resFile = (id: string) => `res-${id}.json`;
export const beatFile = (view: string) => `beat-${view}`;
/** A heartbeat of the engine older than this is a dead engine. */
export const ALIVE_STALE_MS = 7_000;
/** How often a screen copy beats while it is open (the engine stops after 20 s without one). */
export const BEAT_MS = 2_000;
/** What a request file holds: `engine` is the token of the engine it is for. */
export const request = (id: string, engine: string, action: string, payload: unknown): string => JSON.stringify({ v: V, id, engine, action, payload });
