// The files the engine and a screen talk through, as the new console writes them. The names, the version and the two delays come from
// shared/src/console-engine/files.ts, which engine/spool.ts reads too: one source, nothing to keep in step.
import { ALIVE_FILE, ALIVE_STALE_MS, BEAT_MS, V, reqFile, resFile } from "../../../../shared/src/console-engine/files.ts";

export { ALIVE_FILE, ALIVE_STALE_MS, BEAT_MS, V, reqFile, resFile };
export const beatFile = (view: string) => `beat-${view}`;
/** What a request file holds: `engine` is the token of the engine it is for. */
export const request = (id: string, engine: string, action: string, payload: unknown): string => JSON.stringify({ v: V, id, engine, action, payload });
