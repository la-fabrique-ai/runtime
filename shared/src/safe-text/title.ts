// Without control characters (an escape sequence could rewrite the terminal
// lines forge printed), and without the invisible characters, so that nothing
// is hidden from the human who reads the text or from GitHub (T-85 removed the
// mention and reference checks: this is no longer about hiding from them).
// A rule by Unicode category, not a list: format characters (Cf: zero-width,
// bidirectional marks, soft hyphen, Arabic letter mark, tags U+E0000-E007F,
// the byte order mark), unassigned code points (Cn: U+2065 and the ones a later
// Unicode will give a meaning), private use (Co) and surrogates (Cs). Cf and Cn
// are not enough: the combining grapheme joiner U+034F, the variation selectors
// and the hangul fillers are other categories and show nothing.
export const INVISIBLE = /[\p{Cf}\p{Cn}\p{Co}\p{Cs}\u034F\uFE00-\uFE0F\u{E0100}-\u{E01EF}\u115F\u1160\u3164\uFFA0]/gu;

// Un titre qui ne dit rien : une fois nettoyé comme le rendu le nettoie (sans caractère de
// contrôle ni invisible), il est vide ou ne tient qu'en ponctuation, symboles et espaces
// (`--`, `###`, `…`). L'hôte le refuse au dépôt, pour un titre de pull request comme pour
// celui d'une proposition de suite : un seul contrôle, que le rendu de la station partage.
// The one class of invisible characters is INVISIBLE above (pr-text.ts re-exports it); a title also drops the control characters.
export const HIDDEN = new RegExp(`\\p{Cc}|${INVISIBLE.source}`, "gu");

export const isEmptyTitle = (title: string): boolean => /^[\p{P}\p{S}\p{Z}\s]*$/u.test(title.replace(HIDDEN, ""));

// Le texte sans ce que HIDDEN retire : la seule classe d'invisibles du dépôt, pour tout texte d'agent qui s'imprime ou s'écrit dans un ticket.
export const stripHidden = (t: string): string => t.replace(HIDDEN, "");
