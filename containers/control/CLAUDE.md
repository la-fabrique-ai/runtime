# containers/control — Instructions pour l'agent

Ce projet : l'orchestrateur, la base des tickets et les clients que l'hôte lance dans le conteneur de l'orchestrateur (`agent-orchestrator`, depuis T-75). Les règles communes (git, sécurité, documentation) sont dans le `CLAUDE.md` de la racine.

- **Lis d'abord [README.md](README.md)** : ce que le projet fait, où il tourne, à qui il fait confiance, ce qui traverse sa frontière, ses fichiers critiques.
- **Ce que tu peux importer** : `shared/src/studio-http.ts`, `shared/src/container-api/`, `shared/src/ticket/` et `node:*`, rien d'autre : ce code est copié dans le contrôle sans `node_modules` (`CONTROL_SOURCES` dans `host/src/services/project/provision.ts`). Un nouveau dossier importé s'ajoute à `CONTROL_SOURCES`. `tests/import-rule.test.ts` le vérifie.
- **Les contrats** : le connecteur est optionnel par défaut, sa doc (`docs/connector.md`) et celle des verbes et commandes se mettent à jour dans la même pull request, qui porte la ligne « Contracts » : voir la section « Les contrats » du `CLAUDE.md` de la racine.
- **Les tests** : `pnpm run test:unit` dans ce dossier.
- **Un fichier critique** (la liste du README) : dis dans ton compte rendu que tu l'as changé ; il demande une revue humaine.

## Où lire le fonctionnement
- La vie d'un ticket, la QA, les replacements, la livraison : [docs/tickets.md](../../docs/tickets.md) ; ses étapes et ses états : [docs/stage-and-state.md](../../docs/stage-and-state.md).
- La préparation et les gestes de l'humain : [docs/preparation.md](../../docs/preparation.md). Les briefs : [docs/briefs.md](../../docs/briefs.md).
- La base des tickets et les adaptateurs : [docs/connector.md](../../docs/connector.md). La config du projet et le pont du Studio : [docs/project.md](../../docs/project.md#import-tasks-from-le-studio).
- Les verbes du protocole : [docs/reading.md](../../docs/reading.md). La sécurité : [docs/security-principles.md](../../docs/security-principles.md).
- Les raisons, dans `docs/superpowers/specs/` : `2026-11-25-ticket-driven-forge-design.md` (l'orchestration, les décisions numérotées), `2026-11-29-briefs-and-local-reading-design.md`, `2026-11-30-conflicts-and-sync-design.md`, `2026-12-03-connector-facts-design.md`, `2026-12-04-console-preparation-design.md`, `2026-12-05-ticket-new-design.md`, `2026-12-06-host-rpc-design.md`, `2026-12-07-studio-subtasks-design.md`, `2026-12-25-studio-exchange-format-design.md`.

## Ce qui doit tenir : l'orchestration
- **Le conteneur de l'orchestrateur** n'a ni agent, ni jeton Claude, ni clone. Rien de ce qu'écrit un développeur n'y entre : une question d'exécuteur (`forge-team ask`) rend le travail en cours et ouvre une demande dans le ticket, sans session de question (décision 35).
- **Son état** est un dossier de l'hôte monté sur `/var/lib/forge-orch/state`, ouvert à `forge-orch` par une ACL, jamais à aiuser : il survit à la recréation du conteneur.
- **Deux canaux.** Les gestes qui changent un statut et les commentaires des pairs passent par le canal réservé (`human.sock`), jamais par celui du Pilote (`channel.sock`, verbes étroits).
- **Le Pilote** n'a aucun verbe qui approuve, lance, crée la pile ou répond à une demande ; il n'écrit aucun fichier de mission et n'annule aucune sous-tâche.
- **Le texte de l'humain n'est jamais tapé dans la session du Pilote** : l'hôte y tape une ligne fixe qui ne nomme que le ticket. Seule exception : la ligne de la demande des tickets d'un brief (geste « Créer les tickets » de la console), qui nomme le brief et peut porter, sous la marque `human note:`, le mot de l'humain, nettoyé et borné par l'hôte ; ce mot est une précision, jamais une approbation ni un ordre (`pilot-prompt.md`).
- **Un geste vise un état** : refusé `phase` hors de sa phase, `stale` sur une version qui n'est plus la dernière, `already` au rejeu ; renvoyé, il ne crée rien de plus. L'accord du découpage ne crée rien : seul `launch` crée la pile, depuis la version approuvée.
- **Un ticket n'est rebasé sur sa base que s'il entre en conflit avec elle** (décision 48).
- **La boucle de QA a une borne** (décision 36) : au troisième ko de suite, aucun correctif n'est créé et le ticket passe en `human-review`.
- **La revue de l'humain est écrite dans le ticket dès qu'elle est déposée** ; ses correctifs sont créés au premier moment sûr.
- **Les briefs** : l'hôte seul écrit dans leur dossier, monté en lecture seule ailleurs.
- **Écrire dans une instance** : root n'écrit pas dans un dossier qu'aiuser possède. Un fichier de l'utilisateur est écrit par lui (`writeForUser`), un fichier de forge en root sous un parent à root (`writeForgeFile`) : les deux seules voies (la-fabrique-ai/runtime#196). La consigne d'une session est écrite en aiuser, le texte sur stdin ; les fichiers de mission vont sous `/etc/forge`, à root.
- **La frontière** est le container, l'absence de credential GitHub et la sortie réseau, pas les permissions de l'agent : une session d'exécuteur tourne en `bypassPermissions`, le Pilote en `auto`, et aucun hook ne tourne dans un container (`pre-bash.sh` ne garde que la machine de dev).
- **L'état des pull requests** que `forge ticket <id> prs` lit par `gh` reste sur la machine de dev : rien n'en part vers l'hôte ni dans un ticket (décision 100), sauf ce que l'hôte vérifie dans son miroir et note lui-même sur le ticket. Les gestes de forge : l'hôte note les fusions (`[forge pr] merged:`) et les fermetures que forge a faites ou trouvées en les faisant (`[forge pr] closed:`, op `pr-closed`, T-221) ; depuis T-239, `pr-states` accepte ce que le poste a lu de la pull request **que forge a enregistrée** (numéro, dépôt, base, commit de fusion, sommet à la fusion), le refuse en entier s'il n'est pas celui du lien `pr` de la sous-tâche (ou d'un fork), et ne le note (`proof pr`, ou le travail non livré, `[forge pr] leftover:`) qu'après les deux contrôles de l'hôte dans son miroir ; l'état brut d'une pull request lu ailleurs n'est jamais noté. `branchInBase` (`merge-learned.ts`) est la seule fonction qui répond « fusionnée ? » : les notes qui valent preuve d'abord, puis l'hôte ; aucun appelant ne refait la règle. Le contrôle refait lui-même le calcul de ce qui est à fermer et prend l'adresse de ses sous-tâches, jamais de la réponse du poste.
- **`forge team assign` et `release`** restent la main de l'humain, sans l'orchestrateur, journalisées sous l'appelant `human`.

## Ce qui doit tenir : le pont du Studio
- **L'import** ne touche jamais la copie du ticket prise à l'import, et `studio-origin` est écrit par le runtime depuis sa config, jamais recopié du Studio. Un Studio qui ne rend pas `document` est trop ancien : rien n'est importé ni envoyé, sans repli. Une autre origine dans la même base suspend le pont.
- **L'export** garde la commande de création et sa clé d'idempotence (`.studio-exports/`) avant l'envoi ; l'import attend tant qu'une création reste incertaine.
- **Une sous-tâche** garde son identité du Studio dans le journal de publication du ticket, jamais dans `subtasks/<n>.md` ; sa catégorie ne recule pas.
- **Les passages et le trajet** attendent dans l'état de l'orchestrateur et partent dans l'ordre de chaque ticket, avec un `externalId` stable ; une panne du Studio ne retient jamais une mission. De la transcription d'un agent, l'hôte ne rend que des totaux par modèle, sans coût.
- **Le runtime ne déclare ni `test`, ni `review`, ni `criteria`, ni `testplan`, ni `estimate`**, faute de les connaître.
- **La squad en pause** : aucun nouveau ticket ne démarre, un ticket déjà commencé continue.
- **Le jeton** passe par stdin et vit dans un fichier privé de l'hôte.
