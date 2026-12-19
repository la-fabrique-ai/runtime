// La phrase d'une préparation de clone qui échoue sur un exécuteur (verrou git
// orphelin que l'hôte n'a pas pu lever, git qui tourne, clone qui refuse un
// switch…). L'hôte l'écrit, l'orchestrateur la reconnaît : la mission va alors
// à un autre exécuteur, et l'exécuteur qui en accumule est mis de côté. Ce n'est
// jamais le cas d'un refus qui vient de la mission (base ou branche absente).
export const prepareFailed = (repository: string, why: string): string => `cannot prepare the clone of ${repository}: ${why}`;

export const isPrepareFailure = (text: string): boolean => / cannot prepare the clone of \S+: /.test(text) || text.startsWith("cannot prepare the clone of ");

// Un refus de préparation que la cause peut être une lecture de forge (un `git status` de l'hôte
// dans l'exécuteur) : l'hôte l'écrit avec cette phrase, l'orchestrateur ne le compte pas parmi
// les échecs qui mettent un exécuteur de côté (un vrai git qui traîne, lui, se compte).
export const PROBABLY_A_READ = "probably a read by forge";
// Seul le garde de l'hôte écrit la phrase, juste après « cannot prepare the clone of <dépôt>: ». Le reste du
// message peut reprendre la sortie de git du clone de l'agent : la phrase n'y compte jamais. On la cherche donc
// derrière la première marque de préparation (celle de l'hôte, écrite avant tout texte de l'agent), nulle part ailleurs.
const PREPARE_MARK = /(?:^| )cannot prepare the clone of \S+: /;
export const isReadRefusal = (text: string): boolean => {
  const m = PREPARE_MARK.exec(text);
  return m !== null && text.startsWith(`${PROBABLY_A_READ}: `, m.index + m[0].length);
};
