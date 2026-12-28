// T-205.2: what the engine keeps of the settings `project.read` gives (T-205.1: the CI under `project.ci`, the rest under `project.settings`). Each field is kept alone, and only
// when it has the shape the host documents: a value out of it is absent, never corrected, and a host that gives none gives none. The texts are the project's (a command, an
// identity, a folder) read on the human's own channel: cleaned of control and invisible characters and bounded here, shown as text, never interpreted.
import { INVISIBLE } from "../../../shared/src/safe-text/title.ts";
import { printable } from "../../../shared/src/safe-text/printable.ts";
import type { HostSize } from "./contract.ts";

type Obj = Record<string, unknown>;
const object = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? v as Obj : {});
/** A one-line text: no control or invisible character, at most `max` characters; null when nothing is left. */
const line = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const text = [...printable(v).replace(INVISIBLE, "").trim()].slice(0, max).join("");
  return text === "" ? null : text;
};

type Repository = HostSize["repositories"][number];

/** The CI, Git LFS and the specs folder of one repository (`project.read`'s `project.repositories.<name>.ci` and `settings.repositories.<name>`). */
export function repositorySettings(ci: unknown, settings: unknown): Pick<Repository, "ci" | "lfs" | "specDir"> {
  const one = object(ci), mine = object(settings);
  const command = line(one.command, 1000);
  const delay = typeof one.timeoutSeconds === "number" && Number.isInteger(one.timeoutSeconds) && one.timeoutSeconds >= 1 && one.timeoutSeconds <= 7200 ? one.timeoutSeconds : null;
  const specDir = mine.specDir === null ? null : line(mine.specDir, 200);
  return {
    ...(command !== null ? { ci: { command, ...(delay !== null ? { timeoutSeconds: delay } : {}) } } : {}),
    ...(typeof mine.lfs === "boolean" ? { lfs: mine.lfs } : {}),
    ...(mine.specDir === null || specDir !== null ? { specDir } : {}),
  };
}

/** The executors', tickets' and briefs' settings; undefined when the host gives none (an older host: the page omits those lines). */
export function projectSettings(raw: unknown): HostSize["settings"] | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const s = object(raw), executors = object(s.executors), tickets = object(s.tickets), briefs = object(s.briefs), studio = object(briefs.studio), id = object(tickets.gitIdentity);
  const exceptions = executors.egressExceptions;
  const name = line(id.name, 100), email = line(id.email, 200), dir = line(briefs.dir, 4096), folder = line(studio.folder, 1000), set = line(studio.set, 200);
  const prefix = typeof tickets.prefix === "string" && /^[A-Z][A-Z0-9]{0,15}$/.test(tickets.prefix) ? tickets.prefix : null;
  return {
    executors: {
      ...(typeof executors.strict === "boolean" ? { strict: executors.strict } : {}),
      ...(typeof exceptions === "number" && Number.isInteger(exceptions) && exceptions >= 0 && exceptions <= 200 ? { egressExceptions: exceptions } : {}),
    },
    tickets: {
      ...(tickets.connector === "markdown" || tickets.connector === "studio" || tickets.connector === "adapter" ? { connector: tickets.connector } : {}),
      ...(prefix !== null ? { prefix } : {}),
      ...(tickets.gitIdentity === null ? { gitIdentity: null } : name !== null && email !== null ? { gitIdentity: { name, email } } : {}),
    },
    briefs: { ...(dir !== null ? { dir } : {}), ...(folder !== null && set !== null ? { studio: { folder, set } } : {}) },
  };
}
