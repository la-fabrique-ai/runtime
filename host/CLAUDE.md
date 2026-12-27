# host — Instructions pour l'agent

Ce projet : Ansible et le programme `forge-host`, sur l'hôte. Les règles communes (git, sécurité, documentation) sont dans le `CLAUDE.md` de la racine.

- **Lis d'abord [README.md](README.md)** : ce que le projet fait, où il tourne, à qui il fait confiance, ce qui traverse sa frontière, ses fichiers critiques.
- **Ce que tu peux importer** : `shared/` seulement (et `node:*`). Aucune exception. `tests/import-rule.test.ts` le vérifie.
- **Les tests** : `pnpm run test:unit`, `test:contract` et `test:bash` dans ce dossier. Pour Ansible, à la racine : `pnpm run test:ansible` et `ansible-lint host/ansible/` ; `ansible/tests/vm-test.sh` seulement dans un exécuteur en VM, et seulement quand le changement touche `ansible/` (une cible, voir la ligne suivante).
- **Test de l'installation d'un hôte** : `host/ansible/tests/vm-test.sh` (une aide de ce dépôt pour tout agent qui peut le lancer, pas un modèle pour les autres dépôts) ne se lance que si ton changement touche `host/ansible/`, et une seule fois, sur une seule cible : sans option (une VM Incus), ou avec `--lima` quand l'Incus de la VM ne sait pas lancer de VM. `--lima` s'ajoute seulement quand le changement touche le modèle Lima (`host/ansible/lima/`) ou le mode local. Le compte rendu dit quelle cible a tourné, ou que le test n'avait pas à tourner (la-fabrique-ai/runtime#359). Un contrôle qui laisse une instance derrière lui (une VM de test) la retire avant qu'un autre ne parte : deux VM de test ne tournent jamais en même temps.
- **Un fichier critique** (la liste du README) : dis dans ton compte rendu que tu l'as changé ; il demande une revue humaine.

## Le contexte du projet
- **Hôte** : Ubuntu 26.04 LTS, Incus 7.0 LTS (dépôt Zabbly), nftables (table `inet forge_host`), fail2ban (sauf en `forge_exposure: local`) — provisionné par `host/ansible/site.yml`. En local, la VM vient du template Lima `host/ansible/lima/forge.yaml`
- **Runtime Incus** : projet `agent-forge`, bridge `forgebr0`, ACL `forge-egress`, profil `agent-forge` ; pour le mode strict, le container `forge-proxy`, son profil, les ACL `forge-proxy` et `forge-egress-strict` — tous créés par `forge setup`
- **Image** `agent-base` : `images:ubuntu/26.04`, Node.js 24, pnpm, Claude Code, Google Chrome headless + `chrome-devtools-mcp`, Docker rootless — construite par `forge image build`

Specs : `docs/superpowers/specs/2026-10-15-v2-runtime-design.md` (runtime),
`docs/superpowers/specs/2026-10-15-v2-host-ansible-design.md` (hôte),
`docs/superpowers/specs/2026-10-17-v2-egress-allowlist-design.md` (mode
strict), `docs/superpowers/specs/2026-10-17-v2-orchestration-herdr-design.md`
(herdr) et `docs/superpowers/specs/2026-10-18-v2-local-mode-docs-design.md`
(mode local et docs).
- Le CLI appelle `incus --project agent-forge` ; le bridge et les ACL vivent
  dans le projet `default`.
- `forge setup` est idempotent : une fois par hôte, et de nouveau après un
  changement de `~/.config/agent-forge/config.json` ou de
  `~/.config/agent-forge/egress-allowlist`. Il avertit d'abord s'il tourne sur
  une machine physique hors installation Ansible (aucune VM ne protège la
  machine). Il vérifie en lecture seule le contrat hôte (pas root, firewall
  nftables, sysctls userns, pool de stockage, `ip_forward`), converge les
  objets Incus (ceux du mode strict seulement avec un Incus assez récent), puis
  retire, une fois, l'ancien bloc de raccourcis herdr de la config de l'utilisateur.
- `forge image build` pilote le cycle de vie de l'image : instance
  `forge-image-build`, publication sous `agent-base`, marquage
  `user.forge.commit`. La configuration de l'instance est faite par Ansible,
  `host/ansible/image.yml` (rôle `forge_image`), via la connexion
  `community.general.incus`.
- Sortie réseau : tout container du projet (contrôle, orchestrateur, exécuteurs en container, aperçu) est lancé avec sa
  propre règle, le proxy et le DHCP (`strictLaunchArgs`, ACL `forge-egress-strict`) ; aucun réglage, aucune option, aucune
  commande ne rend une sortie directe (`forge egress … open` n'existe plus). `strict` dans `project.executors` ne choisit que
  la liste du proxy (fermée, ou tout nom public). Un container d'avant garde la carte ouverte du profil `agent-forge` jusqu'à son
  passage : `forge update` (la convergence, `services/egress/passage.ts`) les passe un par un, après une vérification
  par une sonde (`passage-reach.ts`), jamais pendant une mission ; le profil change en dernier (`agent-profile.ts`).

- **Conteneur relais** (mode contributeur) : `forge-relay`, créé par `forge setup` seulement sur un hôte qui a un dépôt en mode contributeur (ou avec `--relay`), puis convergé par lui sans jamais être retiré (jamais par Ansible), seul à tenir la clé de l'App GitHub ; son ACL ne joint que le port relais de `forge-proxy` (3129), ouvert à sa seule adresse, où une règle fixe laisse passer `github.com` et `api.github.com`. Le service « prêt ? » y est poussé par l'hôte (son Node et trois fichiers de `shared/src/contributor/`) et tourne dans le conteneur : le jeton de l'App n'en sort pas, l'hôte ne lit qu'une réponse de forme fermée. Sans `forge-proxy` (Incus trop ancien), aucun conteneur relais et aucun repli ouvert.

## Les capacités de l'hôte (`hello`)
- `hello` rend, en plus des verbes, `capabilities` (des noms courts et stables, `domaine.sujet`) et `commitDate`, deux champs optionnels qu'un poste plus ancien ignore. La liste décrit ce que l'hôte sait faire, elle n'autorise rien : chaque demande reste validée comme avant.
- **Une capacité se déclare à côté du code qui la porte** : un fichier `<code>.capabilities.ts` qui exporte `CAPABILITIES`, par exemple `src/services/project/studio-write.capabilities.ts`. `src/workstation-api/capabilities.ts` les rassemble ; il n'y a pas de liste centrale, et aucun numéro de version n'est tenu dans le dépôt.
- **Quand en ajouter une** : quand le poste doit connaître, avant d'agir, un champ, un verbe ou un comportement nouveau de l'hôte (ou une commande de l'hôte hors protocole, tant qu'elle existe). Le poste la demande par le contrôle commun ; il ne reconnaît jamais un hôte ancien à un message, à un code détourné ou à l'absence d'un verbe.
- Les noms sont stables : on n'en renomme pas, on en ajoute. Le protocole et son client sont des fichiers critiques.
