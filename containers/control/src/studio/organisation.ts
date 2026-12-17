// Le jeton du pont doit être de l'organisation que la config nomme
// (project.tickets.studio.organisation, écrite par forge connect studio). Le
// fetch de chaque pont passe par ce garde : avant la première requête d'un
// jeton, il lit GET /api/v1/me et refuse, sans rien envoyer d'autre, un jeton
// d'une autre organisation. Une organisation écrite dans la config reste
// exigée : un /me qui n'en donne aucune (un Studio revenu d'avant les
// organisations, ou un jeton qui n'en a pas) est refusé aussi ; sans
// organisation dans la config, rien n'est vérifié, comme avant. Le verdict d'un jeton est gardé
// jusqu'à ce que le fichier en donne un autre ; une erreur de lecture ne
// l'est pas, et le tour suivant relit /me.
import { studioOrganisation, type StudioSettings } from "../../../../shared/src/ticket/studio-source.ts";
import { StudioError, studioRequest } from "../../../../shared/src/studio-http.ts";

export function organisationGuard(settings: StudioSettings, send: typeof fetch): typeof fetch {
  const expected = settings.organisation;
  if (expected === undefined) return send;
  let checked: { authorization: string; refusal: string | null } | null = null;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const authorization = new Headers(init?.headers).get("authorization") ?? "";
    if (checked?.authorization !== authorization) {
      const me = await studioRequest(new URL("/api/v1/me", settings.origin), authorization.replace(/^Bearer /, ""), send,
        init?.signal ?? undefined);
      let found: { slug: string } | null;
      try {
        found = studioOrganisation(me);
      } catch (e) {
        throw new StudioError((e as Error).message);
      }
      checked = {
        authorization,
        refusal: found === null
          ? `the Studio names no organisation for this token, but the bridge expects ${expected}. Check the Studio, or reconnect: forge connect studio.`
          : found.slug === expected ? null
          : `this token belongs to the organisation ${found.slug}, not ${expected}. Reconnect with a token of ${expected}: forge connect studio.`,
      };
    }
    if (checked.refusal !== null) throw new StudioError(checked.refusal);
    return send(input, init);
  }) as typeof fetch;
}
