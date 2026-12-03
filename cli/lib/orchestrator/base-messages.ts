// Les phrases d'une base absente (première installation, §6.1), partagées par
// l'hôte (converge, sync, assign) et l'orchestrateur (create-tickets,
// create-stack) : chacune nomme le dépôt et la commande à lancer.

// Un dépôt sans aucun commit. `ownerRepo` quand on le connaît ; `host` quand la
// commande se lance depuis la machine de l'humain.
export const emptyRepo = (name: string, ownerRepo?: string | null, host?: string): string =>
  `${name}${ownerRepo ? ` (${ownerRepo})` : ""} has no commit yet: push a first commit to it, then run forge team sync ${name}${host ? ` --host ${host}` : ""}`;

// Une branche de base qui n'est pas dans le miroir d'origine.
export const noBranch = (name: string, branch: string): string =>
  `${name} has no branch ${branch}: push it, then run forge team sync ${name}`;

// Un refus de l'hôte fait de l'une de ces deux phrases : la base est absente
// (le code branch-missing des problèmes, #240, lot 3).
export const isBaseMissing = (text: string): boolean =>
  / has no commit yet: push a first commit to it, then run forge team sync /.test(text) || / has no branch \S+: push it, then run forge team sync /.test(text);
