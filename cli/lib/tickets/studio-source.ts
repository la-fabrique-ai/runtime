// L’identité d’une tâche du Studio reste la même lorsque sa clé lisible change.
export type StudioSource = { origin: string; id: string; backlog: string; key: string };
export type StudioSettings = { origin: string; backlog: string; epic: string; repository: string; credential: string };

export const studioId = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export const studioKey = (v: unknown, backlog: string): v is string =>
  typeof v === "string" && /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,8}$/.test(v) && v.startsWith(backlog + "-");

export function studioOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^https:\/\/[a-z0-9.[\]:-]+\/?$/i.test(raw)) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export function parseStudioSettings(raw: unknown, at: string): StudioSettings {
  // Une valeur collée à la place du chemin peut être le jeton lui-même.
  if (typeof raw !== "object" || raw === null || Array.isArray(raw) ||
      Object.keys(raw).some(k => !["origin", "backlog", "epic", "repository", "credential"].includes(k))) {
    throw new Error(`${at} must contain origin, backlog, epic, repository and credential`);
  }
  const { origin: url, backlog, epic, repository, credential } = raw as Record<string, unknown>;
  const origin = studioOrigin(url);
  if (!origin) throw new Error(`${at}.origin must be an HTTPS origin, such as https://studio.example`);
  if (typeof backlog !== "string" || !/^[A-Z][A-Z0-9]{1,9}$/i.test(backlog)) throw new Error(`${at}.backlog must be a Studio backlog key`);
  if (typeof epic !== "string" || !studioKey(epic.toUpperCase(), backlog.toUpperCase())) throw new Error(`${at}.epic must be an item key from this backlog`);
  if (typeof repository !== "string" || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(repository)) throw new Error(`${at}.repository must name a repository in this project`);
  if (typeof credential !== "string" || !/^(?:~\/|\/).+/.test(credential) || /[\x00-\x1f\x7f]/.test(credential)) {
    throw new Error(`${at}.credential must be an absolute path (or ~/…) to the token file on the host`);
  }
  return { origin, backlog: backlog.toUpperCase(), epic: epic.toUpperCase(), repository, credential };
}
