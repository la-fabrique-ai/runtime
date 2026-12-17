// La phrase d'une préparation de clone qui échoue sur un exécuteur (verrou git
// orphelin que l'hôte n'a pas pu lever, git qui tourne, clone qui refuse un
// switch…). L'hôte l'écrit, l'orchestrateur la reconnaît : la mission va alors
// à un autre exécuteur, et l'exécuteur qui en accumule est mis de côté. Ce n'est
// jamais le cas d'un refus qui vient de la mission (base ou branche absente).
export const prepareFailed = (repository: string, why: string): string => `cannot prepare the clone of ${repository}: ${why}`;

export const isPrepareFailure = (text: string): boolean => / cannot prepare the clone of \S+: /.test(text) || text.startsWith("cannot prepare the clone of ");
