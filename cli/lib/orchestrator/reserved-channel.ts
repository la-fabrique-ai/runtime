// Le canal réservé aux gestes de l'humain (plan 3d) : la socket de l'orchestrateur, 600 à forge-orch,
// que l'hôte atteint en lançant human-client.ts sous cet utilisateur. L'hôte en lit le chemin pour
// l'unité de l'orchestrateur (design des sous-projets, §5).
export const HUMAN_SOCKET = "/run/forge-orch/human.sock";
