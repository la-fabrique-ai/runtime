# Chantier 2 — la carte des fichiers (brouillon 3)

Brouillon à relire ensemble, en français pour décider vite. Le design final
sera en anglais comme les autres specs, et ce fichier disparaîtra dedans.

Chaque ligne : le nouveau fichier, son rôle, puis `←` son origine quand elle
n'est pas évidente. Les marques :

- **[coupe]** le fichier d'origine sert deux côtés ou plusieurs commandes : il
  est coupé ;
- **[n]** renvoie à une décision de la liste à la fin ; **[13]** est la seule encore ouverte ;
- **[critique]** tient une frontière de sécurité : revue humaine obligatoire.

Rien ne change de comportement.

## Les règles de la carte

1. Un dossier par endroit où le code tourne. Chacun est un projet, avec son
   `package.json`, son `README.md`, son `CLAUDE.md`.
2. Dans un projet, tout le TypeScript est sous `src/` (un build écrira un jour
   dans `dist/`). Ce qui n'est pas du TypeScript (Ansible, scripts, prompts)
   est à côté de `src/`.
3. Une CLI a une entrée, puis `commands/` : **un fichier par sous-commande**,
   rangé dans un sous-dossier par sujet. Le chemin se lit comme la commande :
   `forge briefs push` est `commands/briefs/push.ts`.
4. Ce que les commandes partagent est dans `services/`, un sous-dossier par
   chose à laquelle on parle (l'hôte, GitHub, Herdr App…), jamais un
   fourre-tout.
5. `shared/` sépare le technique (le protocole, le texte sûr) du métier (un
   ticket : ses champs, son format, son cycle).
6. Un projet n'importe que `shared/`, jamais un autre projet. Un test le
   vérifie.
7. Un dossier se nomme par ce à quoi il sert, pas par sa technique : `container-api`
   et `workstation-api`, pas `api` et `rpc`. Le protocole peut changer, le
   dossier reste.
8. Un lanceur ne se copie pas : `forge`, `forge-host` et `forge-relay` sont
   des liens vers un seul script (`shared/launcher.sh`), qui garde ses deux
   vérifications (Node 24, dépendances installées) et lance `src/<son nom>.ts`.

Ces règles valent après le chantier : elles vont dans `CLAUDE.md` et
`CONTRIBUTING.md` (« ranger par ce que ça fait, garder les fichiers digestes »),
et le test des imports les tient.

## Vue d'ensemble

```
workstation/     la CLI `forge` (la machine de l'humain) et la console
host/            Ansible, la CLI `forge-host`, les deux services de l'hôte
containers/
  common/        ce qui est posé dans tout container
  control/       le rôle contrôle : l'orchestrateur, la base des tickets, le Pilote
  executor/      le rôle exécuteur : sa consigne, ses skills
shared/          ce que plusieurs projets lisent
contributor/     le relais et la VM du contributeur
docs/  .github/  .githooks/     inchangés
```

`control` passe sous `containers/` : un container a un rôle, contrôle ou
exécuteur, et chaque rôle a son dossier. L'orchestrateur y reste un projet à
lui (`containers/control/`, son `package.json`, son `src/`).

---

## 1. `workstation/` — la machine de l'humain

```
workstation/
  package.json  README.md  CLAUDE.md
  forge                       un lien vers shared/launcher.sh                      ← cli/forge
  src/
    forge.ts                  argv vers une commande ; une erreur devient un message et un code   ← cli/forge.ts [coupe]
    commands/
    services/
    ui/
  console/                    ← herdr/console et herdr/mods/forge  (déplacés tels quels, rien n'est recoupé)
  tests/
```

### `src/commands/` — un fichier par sous-commande

```
commands/
  machine/                    installer et tenir une machine
    init.ts                   forge init : de rien à un Pilote, étape par étape
    install.ts                forge install : installer ou mettre à jour un hôte        (810 l.) [4]
    update.ts                 forge update : déployer forge seul sur un hôte installé
    start.ts                  forge start : tout remettre debout après avoir fermé
    remove.ts                 forge remove : désinstaller un hôte de cette machine
    destroy.ts                forge destroy : désinstaller forge de cette machine
    hosts.ts                  forge hosts : les hôtes installés, lus dans hosts.json
    cloud.ts                  forge cloud create|start|stop|rebuild : un hôte cloud       ← commands/cloud.ts [7]

  project/                    déclarer le projet et ses outils
    project.ts                forge project : le guide qui déclare le projet            (577 l.) [4]
    connect-studio.ts         forge connect studio : brancher le pont du Studio         ← commands/connect.ts
    add.ts                    forge add claude|codex|opencode : la connexion d'un outil
    agents.ts                 forge agents : quel outil et quel modèle par rôle         ← commands/agents.ts [coupe]

  team/                       les containers de l'équipe                                ← commands/team-laptop.ts [coupe]
    up.ts                     forge team up : converger l'hôte, ajouter les machines à Herdr App
    status.ts                 forge team status
    assign.ts                 forge team assign : confier une sous-tâche à la main
    release.ts                forge team release
    sync.ts                   forge team sync <dépôt> : rafraîchir un miroir
    summary.ts                forge team summary : ce que lit la barre de Herdr App
    hc-via.ts                 forge hc-via : le transport de Herdr App, côté humain     ← commands/hc-via.ts

  briefs/                     ← commands/briefs.ts [coupe]
    push.ts                   forge briefs push <dossier>
    pull.ts                   forge briefs pull
    show.ts                   forge briefs show

  ticket/                     un ticket
    list.ts                   forge tickets                                             ← commands/tickets.ts [coupe]
    show.ts                   forge ticket <id>, forge ticket <id> revision             ← commands/tickets.ts [coupe]
    prs.ts                    forge ticket <id> prs : l'état des PR du ticket, lu par gh   ← commands/ticket-prs.ts
    workflow/                 ce qui fait avancer un ticket [13]              ← commands/gestures.ts [coupe]
      new.ts                  forge ticket new : créer un ticket
      prepare.ts              forge prepare <ticket> : ouvrir sa préparation avec le Pilote
      note.ts                 forge ticket note <ticket> : ajouter une note à la demande
      tell.ts                 forge tell <ticket> : dire quelque chose au Pilote sur ce ticket
      spec-request.ts         forge spec request <ticket> : demander la spec
      request-change.ts       forge request-change <ticket> <spec|split>
      approve.ts              forge approve <ticket> <spec|split>
      answer.ts               forge answer <ticket> <n> : répondre à la demande n       ← commands/answer.ts
      cancel.ts               forge cancel <ticket> : annuler le ticket entier          ← commands/cancel.ts
      retry.ts                forge retry <ticket> : relancer un ticket bloqué          ← commands/retry.ts

  pilot/                      la session du Pilote
    open.ts                   forge pilot <ticket> : ouvrir un ticket dans le terminal du Pilote   ← commands/pilot.ts [coupe] [9]
    send.ts                   forge pilot send : écrire un message au Pilote
    messages.ts               forge pilot messages : lire la conversation               ← commands/pilot-messages.ts

  git/                        ce qui touche le clone de l'humain et GitHub [critique]
    fetch.ts                  forge fetch : ramener les branches des agents dans le clone
    preview.ts                forge preview : le haut de la pile dans un worktree, puis le lancer
    ship.ts                   forge ship : re-signer, pousser, ouvrir les PR
    comments.ts               forge comments : importer les commentaires des pairs
    sync.ts                   forge sync : rafraîchir les miroirs, dire quelles PR sont fusionnées

  call.ts                     forge call <verbe> : une requête du protocole à la main
  completion.ts               forge completion                                          ← commands/completion.ts [coupe]
```

Ce que font exactement les trois commandes qui n'étaient pas claires :

- `forge answer <ticket> <n>` : un ticket peut porter des **demandes**
  numérotées (la question d'un développeur bloqué, un brief qui a changé). Tant
  qu'une demande est ouverte, le ticket attend. `answer` écrit la réponse à la
  demande `n`.
- `forge cancel <ticket>` : annule **le ticket entier** (statut `cancelled`).
  Rien d'autre ne s'annule par cette commande.
- `forge retry <ticket>` : quand une mission échoue (un exécuteur qui ne
  démarre pas, une base absente), l'orchestrateur attend avant de réessayer.
  `retry` lui fait **oublier ces attentes** pour ce ticket : il réessaie au
  tour suivant. Aucun statut ne change.

### `src/services/` — ce à quoi les commandes parlent

```
services/
  host/                       parler à l'hôte
    state.ts                  hosts.json : les hôtes installés, sans secret              ← laptop/state.ts
    remote.ts                 lancer une commande sur l'hôte par son alias SSH
    rpc-client.ts             le client du protocole : une requête, une ligne de réponse
    answered.ts               ce qu'une commande fait d'une réponse : --json, code de sortie
    reading.ts                les lectures (tickets, briefs), vérifiées
    stack.ts                  la pile d'un ticket, vérifiée champ par champ              ← laptop/ticket.ts
    host-line.ts              lire la sortie d'un `forge-host team …` dans un guide
    pilot-deadline.ts         le budget de temps d'un envoi au Pilote, côté client       ← pilot-deadline.ts [coupe]

  install/                    installer un hôte
    prereqs.ts                les outils qu'il faut sur la machine
    prereqs-install.ts        les installer par Homebrew après un oui
    keys.ts                   la clé SSH que GitHub accepte, et l'agent qui la porte
    ssh-config.ts             le bloc SSH de forge dans ~/.ssh/config.d/ [critique]
    lima.ts                   la VM locale forge-local
    inventory.ts              l'inventaire Ansible généré pour un hôte
    host-steps.ts             les étapes lancées sur l'hôte : identité git, login, setup, image
    sizing.ts                 mémoire, CPU, nombre d'exécuteurs                          ← cli/lib/sizing.ts
    paths.ts                  les chemins de cette machine                               ← cli/lib/paths.ts [coupe]
    cloud.ts                  les réglages cloud, le pilote OpenTofu                     ← laptop/cloud.ts [7]

  herdr/                      Herdr App
    machines.ts               une machine de Herdr App par container
    bar.ts                    placer la barre forge                                      ← laptop/herdr-bar.ts
    console.ts                préparer l'installation séparée de la console
    hc.ts                     la version de herdr-core attendue                          ← cli/lib/hc.ts

  git/                        le clone et GitHub [critique]
    clone.ts                  le clone du développeur, son remote vers le miroir des agents
    clones.ts                 le clone de travail de chaque dépôt, dans la config
    ship-plan.ts              quels commits rejouer, sur quoi ; calcul pur
    replay.ts                 rejouer les commits, les signer, pousser
    pr.ts                     ouvrir ou retrouver la PR par gh
    github-comments.ts        lire les commentaires d'une PR, filtrés par auteur
    preview.ts                ce que preview sait d'un projet web
```

### `src/ui/` — le terminal

```
ui/
  help.ts                     l'aide de forge, groupée par moment                        ← cli/lib/help.ts [coupe]
  pick-ticket.ts              proposer un ticket quand la commande n'en nomme pas        ← laptop/pick-ticket.ts
  diagnostic.ts               avec --json, la ligne d'erreur qu'un écran lit
```

### `console/` — déplacée, pas recoupée

```
console/                      ← herdr/console, mêmes fichiers, mêmes noms
  install.ts  launch.sh  browse.sh  engine.sh  tsconfig.json
  engine/     cli.ts  deps.ts  contract.ts  engine.ts  forge.ts  rpc.ts  from-runtime.ts
  screen/     main.ts (7866 l.)  mod.json  bar/  icons/
  herdr-types/  gpui-kit.d.ts  herdr.d.ts
  forge-bar/  logic.js  main.js  mod.json      la barre forge de Herdr App   ← herdr/mods/forge
```

Seuls les imports du moteur vers `../src/services/…` et `shared/` changent.

---

## 2. `host/` — la VM qui porte Incus

```
host/
  package.json  README.md  CLAUDE.md
  forge-host                  un lien vers shared/launcher.sh
  ansible/                    ← ansible/  (déplacé entier)
  src/
    forge-host.ts             argv vers une commande de l'hôte            ← cli/forge.ts [coupe]
    commands/
    services/
    container-api/            ce que l'hôte offre aux containers (interne)
    workstation-api/          ce que l'hôte offre à la machine de l'humain
  tests/
```

### `ansible/` — installer et durcir la machine

```
ansible/
  site.yml                    le playbook de l'hôte
  preflight/                  controller, target, inputs, port, forge_users : vérifier avant de toucher
  roles/base/           (10)  paquets, mises à jour, heure
  roles/hardening/       (3)  durcissement SSH et noyau [critique]
  roles/firewall/        (6)  nftables, table inet forge_host [critique]
  roles/fail2ban/        (3)  fail2ban, hors mode local
  roles/incus/           (4)  Incus 7.0 depuis Zabbly
  roles/forge_users/    (11)  l'utilisateur forge, le déploiement de forge, l'unité systemd de l'API [critique]
  roles/forge_memory_watchdog/ (7)   le surveillant mémoire des containers
  image.yml, roles/forge_image/ (15) ce qui est installé dans l'image agent-base
  lima/forge.yaml             le modèle de la VM locale
  inventory.example.yml  inventory.lima.example.yml  requirements.yml  README.md
  tests/                      unit/, verify/, vm-test.sh
  contributor.yml  relay.yml  roles/forge_contributor/ (9)  roles/forge_relay/ (6)  
```

### `src/commands/` — un fichier par sous-commande

```
commands/
  runtime/                    Incus et l'image
    setup.ts                  forge-host setup : converger les objets Incus
    image-build.ts            forge-host image build                       ← commands/image.ts [coupe]
    image-commit.ts           forge-host image commit                      ← commands/image.ts [coupe]
    egress.ts                 forge-host egress <container> strict|open
    egress-log.ts             forge-host egress log                        ← commands/egress.ts [coupe]

  team/                       les containers du projet                     ← commands/team.ts (812 l.) [coupe]
    converge.ts               team converge : créer ou démarrer, installer l'orchestrateur
    status.ts                 team status
    assign.ts                 team assign : la main de l'humain, journalisée
    release.ts                team release
    sync.ts                   team sync <dépôt> : rafraîchir un miroir
    for-repo.ts  task-base.ts team for-repo, team task-base : ce que fetch et ship demandent
    ticket.ts                 team ticket <id> : la pile d'un ticket
    shipped.ts                team shipped : dire au canal réservé qu'une pile est poussée
    merged.ts                 team merged
    peer-comments.ts          team peer-comments
    project-write.ts          team project-write : écrire la config du projet
    studio-write.ts           team studio-write : brancher le pont, le jeton sur stdin
    studio-sync.ts            team studio-sync
    project-read.ts           team project-read : rendre la config du projet au guide
    repositories.ts           team repositories
    repo-check.ts             team repo-check : vérifier qu'un dépôt se clone
    pr-states.ts              team pr-states : dire au canal réservé l'état des PR
    upload-pack.ts            team upload-pack <dépôt> : ce que le git fetch de l'humain appelle
    briefs-receive.ts  briefs-send.ts  briefs-sent.ts  briefs-list.ts  briefs-changed.ts
                              team briefs-* : recevoir, renvoyer, lister un jeu de briefs

  pilot.ts                    forge-host pilot : démarrer le Pilote        ← commands/pilot.ts [coupe]
  rpc.ts                      forge-host rpc : l'entrée du protocole
  completion.ts               forge-host completion                        ← commands/completion.ts [coupe]

  internal/                   ce que forge, systemd ou git appellent, jamais un humain
    api-serve.ts              forge-host api serve : lancé par systemd     ← commands/api.ts
    notify.ts                 appelé par le surveillant mémoire
    hc-exec.ts                le transport de Herdr App, côté hôte [critique]
    upload-pack.ts            sert le git fetch de la machine de l'humain [critique]

    list.ts  stop.ts  delete.ts   forge-host list|stop|delete : encore utilisées (egress et setup y renvoient) [5]
    resolve.ts                proposer un container quand la commande n'en nomme pas   (à ranger sous runtime/)
```

### `src/services/`

```
services/
  incus/                      parler à Incus
    incus.ts                  le transport : lance incus, ne sait rien de forge
    objects.ts                les objets que setup possède : projet, bridge, ACL, profil, idmap [critique]
    converge.ts               comparer un objet à l'attendu, n'écrire que s'il diffère
    host-contract.ts          le contrat hôte, en lecture seule             ← cli/lib/host.ts
    containers.ts             container ↔ dépôt, mode, tampon d'image
    session.ts                démarrer un container en respectant sa sortie réseau
    worktrees.ts  wip.ts      worktrees et travail oublié d'un container (pour list, stop, delete)

  egress/                     le mode strict [critique, tout le dossier]
    allowlist.ts              la liste blanche, validée strictement
    proxy.ts                  le container forge-proxy et sa config squid
    strict.ts                 les réglages de proxy d'un container strict

  project/                    les containers d'un projet
    project.ts                les noms : le contrôle, les exécuteurs, les miroirs
    provision.ts              créer le contrôle et les exécuteurs : montages, ACL, sockets   ← project-provision.ts (810 l.) [critique] [4]
    provision-parts.ts        préconditions, token, mise à jour de Claude Code               ← commands/provision.ts
    agent-files.ts            ce que forge pose dans un container [critique]
    reference-kit.ts          pousser le kit (prompts, skills)
    dotenv.ts                 lire le .env d'un rôle, jamais exécuté
    agents.ts                 les réglages des agents : lire, changer                        ← agent-settings.ts + commands/agents.ts [coupe]
    write.ts                  écrire la config du projet                                     ← project-write.ts
    studio-write.ts           ranger le jeton du Studio dans un fichier privé [critique]
    deploy-key.ts             vérifier la clé de déploiement d'un dépôt
    team-memory.ts            la mémoire promise aux containers contre celle de l'hôte

  config/
    config.ts                 la config de forge sur l'hôte, validée strictement
    paths.ts                  les chemins de l'hôte                                          ← cli/lib/paths.ts [coupe]
    host-paths.ts             résoudre ~/, suivre les liens, tester l'inclusion [critique]

  git/                        les miroirs
    mirror.ts                 les miroirs nus : jamais de git dans un dossier qu'un agent écrit [critique]
    repo-base.ts              la branche de base de chaque dépôt
    branch-records.ts         pour chaque branche : son ticket, sa sous-tâche, sa base

  briefs/
    store.ts                  le dossier des briefs : lister, hacher, lire                   ← briefs.ts
    receive.ts                recevoir une archive venue du dehors, entrée par entrée        ← briefs-transfer.ts [coupe] [critique]
    changes.ts                un brief qui change : quels tickets en viennent                ← briefs-changes.ts
    write.ts                  ce que l'hôte y écrit à la demande de l'orchestrateur          ← briefs-host.ts

  sessions/                   les terminaux des agents
    hc-session.ts             piloter une session par incus exec : un argv, jamais un shell [critique]
    pilot.ts                  la session du Pilote : seul l'humain y écrit
    pilot-notice.ts           la ligne fixe tapée chez le Pilote
    pilot-deadline.ts         le budget de temps, sur l'horloge de l'hôte                    ← pilot-deadline.ts [coupe]

  help.ts                     l'aide de forge-host                                           ← cli/lib/help.ts [coupe]
```

`cli/lib/side.ts` (« sur quelle machine tourne cette commande ») disparaît :
deux programmes, plus de question.

### `src/container-api/` — ce que l'hôte offre aux containers [critique, tout le dossier]

Un service (`forge-host api serve`, une socket par container). Seuls
l'orchestrateur et les exécuteurs l'appellent.

```
container-api/
  server.ts                   une socket Unix par container : l'appelant est la socket, jamais ce que dit la requête
  access.ts                   poser la socket dans le container (device proxy)
  missions.ts                 les verbes : assign, release, done, ask, stack, events, brief-write…  (1257 l.) [4]
  mission-lock.ts             le verrou des changements de mission
  journal.ts                  le journal : piste d'audit et source des évènements
  refresh.ts                  rafraîchir un miroir avec la clé de déploiement
  limits.ts                   les plafonds d'une requête et d'une consigne                   ← api/protocol.ts
```

### `src/workstation-api/` — ce que l'hôte offre à la machine de l'humain

Une commande (`forge-host rpc`, par SSH). `forge` et la console l'appellent.

```
workstation-api/
  server.ts                   une requête sur stdin, une ligne de réponse
  handlers.ts                 verbe → fonction
  reads.ts                    les lectures : tickets, ticket, révision, brief, statut
  ticket-workflow.ts          ce qui fait avancer un ticket, envoyé au canal réservé         ← rpc/gestures.ts [13]
  pilot.ts                    démarrer le Pilote, lui écrire, lire sa conversation
  agents.ts                   agents.read, agents.write
  actions.ts                  ce qu'un ticket accepte maintenant (pour les menus)
  control.ts                  atteindre le contrôle depuis l'hôte, chaque échec avec son code
```

---

## 3. `containers/` — ce qui tourne dans un container

### `containers/common/` — posé dans tout container (aucune dépendance)

```
common/
  README.md
  forge-agent                 le lanceur de l'agent : le token pour le seul processus de l'agent [critique]
  forge-team                  comment un agent parle à forge : une ligne JSON vers une socket [critique]
  agent-instructions.md       les instructions d'un agent, posées comme CLAUDE.md               ← container/CLAUDE.md
  settings.json  claude.json  les réglages de Claude Code
  opencode-status.js          le statut d'OpenCode pour son terminal
  pre-bash.sh                 le hook de la machine de dev et de la VM de dev
  roles.json                  quel rôle reçoit quoi                                             ← teams/reference/roles.json
  agents/                     branch-reviewer.md, scout.md, spec-reader.md                      ← teams/reference/agents
  skills/                     les 11 skills ; roles.json dit lesquelles vont à quel rôle        ← teams/reference/skills
```

### `containers/control/` — le rôle contrôle

Un service (l'orchestrateur), pas une CLI. Il n'importe que `shared/`.

```
control/
  package.json  README.md  CLAUDE.md
  pilot-prompt.md             la consigne du Pilote                                ← teams/reference/prompts/control.md
  src/
    orchestrator.ts           le processus : un tour toutes les N secondes         ← cli/orchestrator.ts
    human-client.ts           le client du canal réservé, lancé par l'hôte [critique]
    markdown-adapter.ts       la base Markdown comme adaptateur : l'exemple
    pilot-transcript.ts       lit le journal de l'outil du Pilote ; seuls les messages projetés sortent [critique]

    orchestrator/
      tick.ts                 un tour : évènements, missions perdues, distribution   (1003 l.) [4]
      channel.ts              les deux sockets : le canal du Pilote, le canal réservé de l'humain  (1536 l.) [critique] [4]
      rule.ts                 quelle sous-tâche lancer, sur quelle base ; fonctions pures
      instruction.ts          le texte des missions envoyé à l'agent
      fixes.ts                un défaut devient un correctif, une seule fois
      problems.ts             les problèmes d'un tour, structurés
      brief-change.ts         la demande d'un brief qui change
      host-client.ts          le client de l'API de l'hôte                           ← orchestrator/host.ts [coupe]

    studio/                   le pont du Studio (provisoire : il deviendra un connecteur [6])
      bridge.ts               importer les tâches d'un epic                          ← orchestrator/studio.ts
      export.ts               un ticket local devient une tâche
      publish.ts              publier les phases et les échanges
      subtasks.ts             les sous-tâches deviennent des soustache
      briefs.ts               un dossier de specs tenu au pas d'un jeu de briefs
      credential.ts           lire le jeton [6]
      outbox.ts               le journal de publication                              ← tickets/studio-outbox.ts

    tickets/                  la base des tickets
      connector.ts            l'interface d'un gestionnaire de tickets
      markdown-base.ts        la base Markdown                                       (1043 l.) [4]
      header.ts               l'en-tête clé: valeur d'un fichier
      adapter-protocol.ts     le protocole JSON-lines des adaptateurs                ← tickets/protocol.ts
      spawn.ts                lancer l'exécutable d'un adaptateur
  tests/
```

### `containers/executor/` — le rôle exécuteur

```
executor/
  README.md
  executor-prompt.md          la consigne d'un exécuteur                             ← teams/reference/prompts/executor.md
```

---

## 4. `shared/` — ce que plusieurs projets lisent

N'importe que `node:*` et zod. Trois sujets, pas un fourre-tout.

```
shared/
  package.json  README.md  CLAUDE.md
  src/
    workstation-api/          TECHNIQUE : le contrat entre la machine de l'humain et l'hôte   ← cli/lib/protocol
      envelope.ts             la requête, la réponse, les codes d'erreur
      verbs.ts                la table des verbes
      results.ts              ce que rend chaque verbe
      pilot-conversation.ts   les seuls champs d'une conversation qui sortent du contrôle
      pilot-reading.ts        vérifier une réponse de pilot.messages
      pilot-diagnostics.ts    les phrases des refus de pilot.send
      briefs-archive.ts       l'archive d'un jeu de briefs : l'écrire, ses bornes             ← briefs-transfer.ts [coupe]

    container-api/            TECHNIQUE : le contrat entre un container et l'hôte
      missions.ts             les types des verbes de mission                                 ← orchestrator/host.ts [coupe]

    ticket/                   MÉTIER : un ticket
      model.ts                ses champs, ses statuts, ses identifiants, ses parseurs
      preparation.ts          où en est une préparation, qui doit l'étape suivante
      waiting.ts              ce que le ticket attend de l'humain, depuis quand
      verdicts.ts             le compte des QA ko, relu dans le ticket
      merged.ts               le commentaire [forge pr] merged
      brief-links.ts          les liens d'un ticket vers ses fichiers de brief               ← orchestrator/links.ts
      base-messages.ts        les phrases d'une base absente
      studio-source.ts        l'identité d'une tâche du Studio

    config/                   MÉTIER : la config d'un projet
      project-config.ts       la clé project : dépôts, exécuteurs, tickets
      config-fields.ts        les lecteurs communs, la forme des erreurs
      agent.ts                les trois outils d'agent

    safe-text/                TECHNIQUE : les frontières de texte [critique]
      validate.ts             les caractères autorisés pour ce qui finit dans une commande
      printable.ts            retirer les caractères de contrôle d'un texte d'agent
      shell.ts                citer un argument pour un shell

    system/                   TECHNIQUE
      context.ts              tout ce que le code fait au monde extérieur passe par ici (les tests le remplacent)
      prompt.ts               les menus numérotés, que context.ts importe (remplacé par @clack au chantier 3)
      ipv4.ts                 arithmétique d'adresses
      table.ts                aligner des colonnes

    studio-http.ts            le client HTTP du Studio (provisoire [6])
  launcher.sh                 le seul lanceur : Node 24, dépendances, puis src/<nom>.ts        ← cli/forge, cli/forge-relay
  tests/
```

---

## 5. `contributor/` — la VM du contributeur et son relais

```
contributor/
  package.json  README.md  CLAUDE.md
  forge-relay                 un lien vers shared/launcher.sh
  infra/aws/                  les objets AWS (OpenTofu) ; d'autres clouds iront à côté   ← infra/aws (7 fichiers)
  src/
    forge-relay.ts            le programme du relais : serve, setup
    commands/
      relay.ts                forge relay publish|pr|comment|reply|read|ci : le bot, sur la VM de dev [7]
    relay/
      serve.ts                la porte d'entrée : tout ce qui arrive vient d'un agent [critique]
      policy.ts               ce que le relais accepte de publier [critique]
      publish.ts              vérifier, re-signer, scanner, pousser
      replay.ts               recréer les commits comme ceux du bot, signés
      scan.ts                 Betterleaks sur les commits et les textes
      text.ts                 ce que le bot écrit en public : ni mention, ni autre dépôt
      github.ts               les quelques opérations GitHub du bot
      config.ts  paths.ts  state.ts  setup.ts
      client.ts               le bout « VM de dev » : une requête par appel SSH
  tests/
```

---

## 6. La racine, les tests, les instructions des agents

```
README.md  README.en.md  CONTRIBUTING.md  SECURITY.md  LICENSE     restent
CLAUDE.md                   réécrit : la carte, les règles communes (git, sécurité), un renvoi par projet
AGENTS.md                   nouveau : une ligne qui renvoie à CLAUDE.md (Codex, OpenCode)
package.json  pnpm-workspace.yaml  pnpm-lock.yaml  tsconfig.json   la racine devient un workspace pnpm
docs/                       reste ; les chemins cités sont mis à jour
.github/  .githooks/  .betterleaksignore  .ansible-lint  .gitignore  .claude/settings.json   restent
```

Dans chaque projet :

- `README.md` (pour l'humain) : ce que le projet fait, où il tourne, à qui il
  fait confiance, ce qui traverse sa frontière, ses fichiers **[critique]**.
- `CLAUDE.md` (pour l'agent, court) : lis le README ; ce que tu peux importer ;
  les fichiers critiques demandent une revue humaine, dis-le dans ton compte
  rendu ; les tests à lancer pour ce projet. `AGENTS.md` y renvoie.

Les tests : `tests/*.test.ts` (167 fichiers), `tests/contract/`,
`tests/integration/`, `tests/lib/`, `tests/fixtures/` et les dix
`tests/test-*.sh` suivent le code qu'ils testent, dans `<projet>/tests/`. Aucun
n'est réécrit (chantier 4). La liste fichier par fichier vient une fois cette
carte décidée.

---

## Les décisions

Prises :

1. `hc.ts` (la version de herdr-core) va dans `workstation`.
2. La console est déplacée, jamais recoupée ; la barre forge va dedans.
3. Ansible entier sous `host/ansible/`, les playbooks du contributeur et du
   relais compris.
4. Les fichiers encore gros (`missions.ts` 1257, `channel.ts` 1536, `tick.ts`
   1003, `markdown-base.ts` 1043, `provision.ts` 810, `install.ts` 810,
   `project.ts` 577) : après ce chantier, un par PR.
5. `list`, `stop`, `delete` restent : `forge egress` et `forge setup` y
   renvoient l'humain, et la doc les décrit. À revoir au chantier 3.
6. Le Studio reste où il est rangé ici, marqué provisoire : il deviendra un
   connecteur, dans un chantier à lui.
7. `forge relay` : son code va dans `contributor/`, il reste une commande du
   programme de l'hôte. `forge cloud` reste dans `workstation` : il est
   tissé avec `forge install` dans les deux sens.
8. Un `package.json` par projet ; l'hôte ne reçoit que `host/`, `containers/`
   et `shared/`.
10. `gesture` disparaît des noms de fichiers ; le champ `gesture` de
    `ticket.md` reste (c'est un format écrit dans les tickets).
11. `container/CLAUDE.md` devient `agent-instructions.md` dans le dépôt.
12. Les skills restent ensemble dans `common/skills/`.

Pour plus tard, hors de ce chantier (chantier 3, la petite CLI) :

9. Retirer `forge pilot <ticket>` ; un `forge inbox` interactif qui montre les
   demandes ouvertes, leur ticket, et permet d'y répondre, à la place de
   `forge answer <ticket> <n>` ; `retry` proposé depuis le ticket.

13. Ce qui fait avancer un ticket se range sous `ticket/workflow/` (et
    `ticket-workflow.ts` côté hôte).
