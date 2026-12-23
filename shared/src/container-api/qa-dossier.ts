// Le dossier de la QA (T-147) : quatre pièces de texte que le rapport d'une QA qui dit ok porte en plus de ses
// textes de pull request. Des textes d'agent : bornés, montrés comme des données, refusés s'ils portent un secret ;
// ils n'approuvent rien et ne lancent rien. L'hôte en contrôle la forme au `done` (host/src/container-api/qa-dossier.ts),
// l'orchestrateur n'en relit que la forme (les bornes sont celles de l'hôte), les lectures les rendent dans l'ordre de `DOSSIER_ORDER`.

// Le genre d'une note de livraison, une liste fermée.
export const DELIVERY_KINDS = ["migration", "variable", "deploy-order", "breaking-contract", "rollback"] as const;
export type DeliveryKind = (typeof DELIVERY_KINDS)[number];
// Une note : ce que l'humain doit faire ou savoir pour livrer. Elle nomme une variable ou un secret, jamais sa valeur.
export type DeliveryNote = { kind: DeliveryKind; text: string };
// Un test à faire par l'humain, pas à pas : ce qu'il lance, et ce qu'il doit voir.
export type HumanTest = { run: string; expect: string };

// Les pièces « s'il y en a » : présentes dans un ok, vides marquées « rien » (une liste vide ; pour l'écart, `NOTHING_MARK`),
// jamais omises. Le résumé est toujours un texte.
export const NOTHING_MARK = "Nothing.";
export type QaDossier = {
  summary?: string; deliveryNotes?: DeliveryNote[]; humanTests?: HumanTest[]; frameGap?: string;
};

// Les bornes, en octets pour un texte : l'hôte les applique au `done`, l'orchestrateur les relit.
export const SUMMARY_MAX = 4_096;
export const DELIVERY_NOTES_MAX = 20;
export const DELIVERY_NOTE_MAX = 1_024;
export const HUMAN_TESTS_MAX = 20;
export const HUMAN_TEST_RUN_MAX = 1_024;
export const HUMAN_TEST_EXPECT_MAX = 1_024;
export const FRAME_GAP_MAX = 4_096;

// L'ordre fixe des lectures : le verdict, les notes de livraison, les tests de l'humain, l'écart avec le cadre,
// le résumé, puis les textes de pull request (le verdict et les textes ne sont pas des pièces du dossier).
export const DOSSIER_ORDER = ["deliveryNotes", "humanTests", "frameGap", "summary"] as const;

export const isNothingMark = (text: string): boolean => /^nothing\.?$/i.test(text.trim());
