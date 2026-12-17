// Le Studio répond 404 : le backlog configuré a peut-être été renommé (ses items changent de
// clé, l'ancienne n'est pas redirigée) ou supprimé, ou la tâche elle-même n'existe plus. Le
// 404 ne les distingue pas, et Runtime ne cherche pas la nouvelle clé seul : il garde ce qu'il
// allait envoyer, dit lequel des deux réglages ne répond plus et ce qui corrige, puis reprend
// seul quand la lecture réussit de nouveau. Rien n'est écarté sur un 404 : seul un geste de
// l'humain écarte une tâche.
import type { StudioSettings } from "../../../../shared/src/ticket/studio-source.ts";

export function backlogNotFound(settings: StudioSettings, key?: string): string {
  return `the Studio answered 404 for ${key ? `${key} in ` : ""}backlog ${settings.backlog}. `
    + "The backlog was probably renamed or deleted in Le Studio. "
    + "Nothing is dropped. If it was renamed, run `forge connect studio` with the new backlog key; sending resumes by itself.";
}
