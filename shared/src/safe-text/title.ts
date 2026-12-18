// Un titre qui ne dit rien : une fois nettoyé comme le rendu le nettoie (sans caractère de
// contrôle ni invisible), il est vide ou ne tient qu'en ponctuation, symboles et espaces
// (`--`, `###`, `…`). L'hôte le refuse au dépôt, pour un titre de pull request comme pour
// celui d'une proposition de suite : un seul contrôle, que le rendu de la station partage.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}͏︀-️\u{E0100}-\u{E01EF}ᅟᅠㅤﾠ]/gu;

export const isEmptyTitle = (title: string): boolean => /^[\p{P}\p{S}\p{Z}\s]*$/u.test(title.replace(HIDDEN, ""));
