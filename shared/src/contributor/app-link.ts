// Le lien de création de l'App GitHub du mode contributeur (design 4.1) : la page de création dans
// l'organisation du client, prérempli par les paramètres de l'adresse. forge n'appelle jamais GitHub :
// il affiche ce lien, l'humain relit, valide, génère la clé et installe l'App. Rien ici n'est un nom
// de compte, d'organisation ou d'hôte : tout vient de ce que l'humain tape et de la config de l'hôte.

// La liste fermée des permissions (design 4.1). Toute permission de plus est une décision du mainteneur ;
// la vérification de « prêt » (T-34.2) relit celle de l'installation contre cette même liste.
export const APP_PERMISSIONS: Readonly<Record<string, "read" | "write">> = {
  contents: "write",
  pull_requests: "write",
  checks: "read",
  statuses: "read",
  actions: "read",
};

// Un nom d'organisation GitHub : lettres, chiffres, tirets, 39 caractères au plus, pas de tiret en tête.
const ORGANISATION = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
// Un nom d'hôte de forge : ce que le poste accepte déjà (validHostName), sans rien d'autre.
const HOST_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
// Les noms d'App GitHub : 34 caractères au plus.
const NAME_MAX = 34;

export type AppLinkInput = { organisation: string; hostName: string; url?: string };

export function isOrganisation(v: string): boolean {
  return ORGANISATION.test(v);
}

// Le nom proposé : il dit de quelle forge vient l'App (les noms sont uniques sur tout GitHub).
export function appName(hostName: string): string {
  if (!HOST_NAME.test(hostName)) throw new Error("not a host name");
  return `forge-${hostName}`.slice(0, NAME_MAX);
}

export function appCreationLink(input: AppLinkInput): string {
  if (!isOrganisation(input.organisation)) throw new Error("not a GitHub organisation name");
  const url = input.url ?? `https://github.com/${input.organisation}`;
  const params = new URLSearchParams({ name: appName(input.hostName), url, public: "false", webhook_active: "false" });
  for (const [permission, level] of Object.entries(APP_PERMISSIONS)) params.set(permission, level);
  return `https://github.com/organizations/${input.organisation}/settings/apps/new?${params.toString()}`;
}
