# Le mode contributeur dans la forge à tickets : l'hôte publie avec une GitHub App

Design du 16 décembre 2026. Il reprend la-fabrique-ai/runtime#347 (ramener
le mode contributeur dans le modèle de la forge) et remplace, une fois
éprouvé, le modèle du 7 novembre (`2026-11-07-dev-vm-contributor-design.md`).

## 1. Pourquoi

Aujourd'hui, un ticket ne sort de la forge que par la machine de l'humain :
`forge fetch`, relecture, puis `forge ship`, qui re-signe chaque commit avec
sa clé et ouvre les pull requests. Rien ne part sans lui devant sa machine.

L'ancien mode contributeur publiait sans lui, mais hors de la forge : un
agent vivant sur l'hôte d'une VM de dev, une seconde VM (le relais) pour
tenir le compte d'un bot, un fork, et ses propres commandes
(`forge relay`). Deux modèles à tenir sûrs, et aucune des forces de la forge
à tickets (Pilote, QA, piles, exécuteurs isolés).

On veut un seul modèle : la forge à tickets, où un dépôt peut être réglé
pour que **l'équipe publie elle-même ses pull requests**, et où la relecture
de l'humain se fait sur GitHub.

## 2. Ce qu'on protège

- **Le dépôt, contre l'équipe.** L'équipe peut pousser des branches
  `agent/…` et ouvrir des pull requests. Elle ne peut jamais fusionner, ni
  écrire ailleurs que sous `agent/`.
- **L'identifiant, contre les agents.** Aucun identifiant GitHub dans un
  container ni dans une VM d'exécuteur. La règle d'aujourd'hui ne change
  pas.
- **Un client, contre un autre.** L'identifiant d'un hôte n'ouvre que les
  dépôts de ce client.
- **L'humain, contre un texte.** Seul un texte écrit sur GitHub par
  quelqu'un qui a le droit d'écriture sur le dépôt est une consigne. Tout
  autre texte est une information.

Ce qu'on ne protège pas, et qu'on dit : **les secrets de la CI du dépôt.**
Une branche poussée dans le dépôt même déclenche ses workflows, avec ce
qu'ils exposent. C'est un risque accepté ; la documentation déconseille ce
mode pour un dépôt dont la CI expose des secrets à une branche.

## 3. Buts, non-buts, anti-buts

**Buts**

- Un dépôt réglé en mode contributeur : quand la QA d'un ticket passe,
  l'hôte publie sa pile seul, signée, en pull requests.
- La relecture de l'humain, la CI et la fusion sont lues sur GitHub par
  l'hôte, et reviennent à l'équipe sans que l'humain repasse par sa machine.
- Le dépôt Runtime est le premier à s'en servir.
- L'ancien modèle (relais, `forge relay`, mode `contributor`) est retiré une
  fois le nouveau éprouvé.

**Non-buts**

- Un agent qui choisit seul son travail : les tickets viennent toujours des
  briefs et du Pilote.
- Créer l'hôte chez un fournisseur cloud : `forge cloud` s'en va avec
  l'ancien modèle (décision du 16 décembre 2026) ; cela se refera
  autrement, plus tard.
- Lire les issues GitHub comme source de tickets.

**Anti-buts** (un échec même si ça marche)

- Un identifiant GitHub dans un container ou une VM d'exécuteur, sous
  quelque forme que ce soit.
- Une fusion faite par l'équipe.
- Deux chemins vers GitHub pour un même dépôt.
- Une App partagée entre plusieurs clients.

## 4. Les décisions

### 4.1 L'identifiant : une GitHub App, une par hôte

- Une **GitHub App privée, créée dans l'organisation du client**, une par
  hôte. La clé privée d'une App fabrique un jeton pour toutes ses
  installations : une App partagée donnerait à l'hôte d'un client les dépôts
  d'un autre.
- **Son nom dit de quelle forge elle vient.** Le guide propose un nom qui
  porte celui de l'hôte (les noms d'App sont uniques sur tout GitHub, il en
  faut un de toute façon), et l'humain peut le changer. Sur une pull
  request, on lit donc quelle forge a publié. Le nom vit dans la config de
  l'hôte, jamais dans le dépôt.
- Installée seulement sur les dépôts réglés en mode contributeur.
- **Elle lit aussi le dépôt.** Dans un dépôt basculé, l'hôte rafraîchit son
  miroir avec un jeton de l'App : ni clé de déploiement, ni agent SSH de
  l'humain, ni geste de sa part. C'est le service de publication qui fait
  ce rafraîchissement, puisque lui seul fabrique un jeton ; le jeton ne
  sort pas de son compte.
- Permissions, liste fermée : contenu en écriture, pull requests en
  écriture ; en lecture seule, les contrôles, les statuts de commit, les
  Actions (pour le journal d'un contrôle qui échoue) et les métadonnées. Ni
  administration, ni workflows. Toute permission de plus est une décision
  du mainteneur.
- Ses jetons durent une heure et sont fabriqués à la demande par l'hôte.
- **L'humain la crée, forge lui donne le lien.** forge affiche le lien de
  la page de création dans l'organisation du client
  (`https://github.com/organizations/<organisation>/settings/apps/new`),
  avec le nom proposé, les permissions de la liste fermée, le webhook
  désactivé et « privée » déjà remplis par les paramètres de l'adresse :
  l'humain relit, valide, génère la clé et installe l'App sur les dépôts
  choisis. Une page de `docs/` décrit ce parcours pas à pas, avec ce lien,
  ce que chaque champ doit valoir et comment le vérifier ensuite. forge
  relit les permissions réelles de l'installation et refuse une App qui en
  a une de plus ou de moins.
- La clé va de la machine de l'humain à l'hôte par l'entrée de SSH :
  jamais affichée, jamais en argument, jamais dans un container.
- La retirer : forge efface la clé de l'hôte et dit de désinstaller l'App ;
  la révocation côté GitHub reste le geste de l'humain.

### 4.2 Qui publie : l'hôte, sous un compte à part

```
exécuteur (VM)       contrôle (container)            hôte                    GitHub
  commits  ──────▶  orchestrateur : « publie T-7 » ─▶ service de publication
  aucun identifiant   aucun identifiant               vérifie, crée les  ──▶ branches agent/…
                                                      commits, ouvre la PR   pull requests
                                                      clé de l'App, 600
```

- Un **service de publication sur l'hôte**, sous son propre compte système,
  seul à lire la clé. L'utilisateur forge ne la lit pas.
- **Ce que ce compte à part protège, et ce qu'il ne protège pas.**
  L'utilisateur forge est de confiance : il équivaut déjà à root par Incus
  (`docs/security-principles.md`). Le compte à part n'est donc pas une
  frontière contre lui ; c'est une défense en profondeur : un défaut d'un
  programme de forge qui lit du texte venu d'un container (l'API de l'hôte)
  n'a pas la clé à sa portée. Le service lit donc la config du projet, les
  branches de l'équipe et l'état des missions tels que l'hôte les tient ;
  il ne se fie à rien de ce que le contrôle affirme, et relit lui-même la
  pile dans le miroir de l'équipe.
- **L'hôte parle maintenant à GitHub en écriture.** C'est un changement de
  l'architecture de sécurité, validé ici par le mainteneur : jusqu'ici
  l'hôte ne faisait que lire.
- L'orchestrateur ne peut demander qu'une chose : **« publie la pile de ce
  ticket »**. Il ne choisit ni le dépôt, ni la branche cible, ni
  l'identifiant. La demande vient d'un container : elle est traitée comme
  non fiable. Le pire qu'un contrôle détourné obtienne est une pull request
  de plus, bornée par les contrôles ci-dessous.
- Le service n'écrit que des références `agent/<ticket>.<n>` du dépôt
  configuré. Toute autre référence est refusée dans le code.

### 4.3 Ce que le service vérifie avant de publier

La première barrière, dans le code de l'hôte ; elle reprend ce que
`forge ship` et l'ancien relais vérifient :

- la pile : pas de commit de fusion, une base connue, l'ordre des
  sous-tâches ;
- les commits et les textes : aucun secret (le même contrôle que
  `forge ship`), aucune mention d'un compte, aucune référence qui lie un
  autre dépôt, le titre et le corps passés par le texte sûr et bornés ;
- aucun changement sous `.github/workflows/` : l'App ne le publie jamais
  (GitHub le refuse aussi à une App sans la permission workflows). Le
  ticket s'arrête et pose la question à l'humain ; s'il dit oui, ce ticket,
  et lui seul, sort par la machine de l'humain (`forge fetch`,
  `forge ship`), qui le relit et le signe : un changement de workflow passe
  toujours par un identifiant humain ;
- **la règle du dépôt** : avant d'activer le mode, puis avant chaque
  publication, l'hôte lit les règles de la branche où le travail finira : la
  branche qui n'est pas `agent/…` au bas de la chaîne (la branche par
  défaut, ou la base déclarée du ticket). Il refuse si elle n'exige pas une
  pull request avec au moins une approbation, ou si l'App peut la
  contourner. Une pull request qui vise une branche `agent/…` (la
  sous-tâche du dessous, ou le ticket dont celui-ci part) est permise : la
  pile s'allonge, d'un ticket à l'autre aussi, et la règle vérifiée est
  toujours celle du bas de la chaîne. C'est la seconde barrière : la défense en
  profondeur.

Un refus arrête le ticket avec un problème qui dit la cause ; rien n'est
poussé.

### 4.4 Les signatures : celle de GitHub

Tout commit publié est signé. La signature de GitHub suffit : elle prouve
une authentification par l'App. L'hôte crée donc les commits **par l'API**
(GitHub ne signe que ceux-là), au lieu de pousser ceux de l'agent par git.
Les arbres sont les mêmes ; l'auteur affiché devient l'App.

**On garde la trace de l'identité git de l'hôte.** Dans l'idéal, l'auteur
du commit resterait l'identité git de l'hôte (celle que portent déjà les
commits de l'agent). Mais GitHub ne signe, a priori, que les commits créés
sans auteur imposé : l'essai 1 le confirme. Selon son résultat :

- si un commit peut être signé avec cet auteur : l'auteur est l'identité
  git de l'hôte ;
- sinon : l'auteur est l'App, et chaque message de commit porte une ligne
  `Co-authored-by:` avec l'identité git de l'hôte, que GitHub affiche comme
  co-auteur.

La signature passe avant l'auteur : un commit non signé n'est jamais
publié pour garder un nom.

### 4.5 Quand : seul, après la QA

- Par défaut, la QA qui passe déclenche la publication, sans geste de
  l'humain. Le ticket passe en `pr-review`.
- **La pull request reste en brouillon tant que la CI n'est pas verte.**
  L'humain n'est prévenu que quand elle est prête à relire. « Verte » :
  tous les contrôles que la règle de la branche exige sont passés ; sans
  contrôle exigé, tous ceux qui se sont déclarés sur le commit sont finis
  sans échec. Si aucun contrôle ne se déclare dans un délai (un dépôt sans
  CI, une pull request du haut d'une pile dont les workflows ne visent que
  la branche par défaut), elle est prête. Un contrôle qui ne finit jamais
  devient, après un délai, un problème du ticket.
- Un réglage du dépôt garde un `human-review` avant la publication, par la
  CLI ou la console, pour qui le veut : l'approbation de l'humain déclenche
  alors la publication par l'hôte, sans sa clé.
- Les piles : une pull request par sous-tâche, chacune visant la branche de
  la précédente, comme `forge ship` aujourd'hui.

### 4.6 Le retour : l'hôte lit GitHub

L'hôte lit, avec l'App, les pull requests des tickets en `pr-review` :

- **La fusion.** Une sous-tâche fusionnée est vue sans `forge sync` ; le
  ticket passe `done` quand toute sa pile l'est.
- **La relecture.** Seuls les commentaires et les revues d'un compte qui a
  **le droit d'écriture sur le dépôt** sont des consignes ; pas de liste à
  tenir. Les autres sont comptés et donnés comme information, jamais obéis.
  **Un bot ou une App n'est jamais un auteur de consigne**, même avec le
  droit d'écriture : un outil de revue qui répète du code écrit par un
  agent deviendrait une voie d'entrée. Une revue « changements demandés »
  renvoie toujours le ticket au Pilote. Les autres commentaires d'un
  mainteneur vont au Pilote, qui les classe comme aujourd'hui (une demande,
  une question, rien à faire) ; une approbation seule ne renvoie rien. Le
  Pilote crée les correctifs ; l'hôte republie ensuite seul.
- **La CI.** L'hôte attend que tous les contrôles du commit aient fini
  avant d'agir : tous les échecs sont corrigés en une seule tournée, pas un
  par un. Un contrôle qui échoue renvoie alors le ticket en développement :
  l'orchestrateur crée lui-même la sous-tâche de correctif, comme après une
  QA ratée, avec le nom du contrôle et son journal donnés comme
  information : un journal de CI est un texte qu'un agent a pu écrire. La
  QA repasse avant de republier, limitée à ce que le correctif touche.
  Après deux corrections qui n'ont pas rendu la CI verte, le ticket
  s'arrête et pose la question à l'humain ; ce compte est à part de celui
  des QA ratées.

### 4.7 Une branche publiée que quelqu'un d'autre a changée

Un mainteneur peut pousser un commit sur une branche `agent/…` publiée, ou
cliquer sur « Update branch » ; un bot du dépôt peut y pousser un correctif
automatique (un formatage, une mise à jour de fichier généré).

- **L'hôte reprend ces commits** dans la branche de l'équipe, qu'ils
  viennent d'un humain ou d'un bot, puis continue : rien de ce qui a été
  poussé n'est perdu ni écrasé. Seul un compte qui a le droit d'écriture
  peut pousser là ; ce que l'hôte reprend est du code, pas une consigne, et
  la QA et la relecture le voient comme le reste.
- Un commit de fusion de la base (« Update branch ») est repris comme un
  replacement sur cette base : la pile n'a toujours aucun commit de fusion.
- Quand l'équipe réécrit ensuite la branche (un correctif plus bas dans la
  pile), le commit repris est recréé par l'App comme les autres, avec son
  auteur d'origine en `Co-authored-by:`.
- Une reprise qui ne s'applique pas proprement arrête le ticket avec un
  problème et une question à l'humain.

### 4.8 Le réglage : par dépôt

- Le mode se règle **par dépôt**, dans le projet (`forge project`) : un
  dépôt reste en livraison par l'humain tant qu'on ne le bascule pas.
- Dans un dépôt basculé, `forge ship` est refusé : un seul chemin vers
  GitHub (la seule exception est le ticket de workflow du 4.3). `forge
  fetch` et `forge review` restent, pour lire. `forge sync` ne transmet
  plus l'état des pull requests de ce dépôt et `forge comments` renvoie à
  GitHub : l'hôte est la seule source de ces faits.
- **La bascule** est refusée tant qu'un ticket de ce dépôt est en
  `pr-review`, livré par l'humain : il finit par le chemin qui l'a livré.
- Les lectures (`forge tickets`, `forge ticket`, la console) disent qu'un
  ticket est publié, où sont ses pull requests, et ce qu'il attend (la CI,
  la relecture, la fusion).

### 4.9 L'ancien modèle disparaît

Décision du mainteneur, le 16 décembre 2026 : l'ancien modèle se retire
tout de suite, sans attendre le nouveau ; plus personne ne s'en sert. Un
ticket à part retire le relais, `forge relay`, le mode `contributor`, les
rôles Ansible `forge_relay` et `forge_contributor`, ce qui ne sert plus
dans `contributor/`, et la section « VM de dev » de `CLAUDE.md`. Les issues
`vm-contributeur` devenues sans objet sont fermées. `forge cloud` s'en va aussi.
Le nouveau mode est construit à côté, dans la forge à tickets ; le dépôt
Runtime s'en sert le premier.

## 5. À vérifier avant de construire

Des essais, sur un dépôt de test, avant d'écrire le plan. Si l'un ne tient
pas, on revient au design.

1. **Créer des commits par l'API avec une App** : ils sortent signés et
   vérifiés ; ce que devient l'auteur, si un auteur imposé (l'identité git
   de l'hôte) garde la signature, et comment GitHub affiche une ligne
   `Co-authored-by:` ; ce qui se passe pour un gros
   fichier, un binaire, un fichier Git LFS, un commit qui touche beaucoup de
   fichiers.
2. **La fusion par l'API** avec les seules permissions contenu et pull
   requests, face à une règle « une pull request, une approbation » : elle
   est bien refusée ; l'App ne peut pas approuver sa propre pull request.
3. **Lire les règles de la branche par défaut** avec les permissions de
   l'App, assez pour savoir si elle est protégée et si l'App la contourne.
4. **Un changement sous `.github/workflows/`** est refusé par GitHub sans
   la permission workflows.
5. **Le droit d'écriture d'un auteur de commentaire** se lit avec les
   permissions de l'App.
6. **Réécrire une branche `agent/…` déjà publiée** (un replacement, un
   correctif) : par l'API, sans droit de forcer ailleurs.
7. **Créer l'App par une description préremplie** : le parcours réel, et ce
   que forge récupère.
8. **Les limites de l'API** pour un ticket de plusieurs sous-tâches et des
   lectures régulières : la fréquence de lecture qui tient.

### 5.1 Les constats (essais du 16 décembre 2026)

Lancés par le mainteneur sur sa machine, avec une App de test et un dépôt
jetable (`docs/superpowers/spikes/contributor-app/essais.mjs`). Le design
tient.

1. **Commits** : signés et vérifiés quand ni auteur ni committer ne sont
   imposés (API git comme GraphQL) ; non signés dès qu'un auteur est
   imposé. **L'auteur est donc toujours l'App**, et l'identité git de
   l'hôte passe en `Co-authored-by:`, qui garde la signature et que GitHub
   affiche comme co-auteur. Un binaire, 500 fichiers, 25 Mo et un objet
   Git LFS passent, signés.
2. **Fusion** : refusée (405), comme la poussée directe (422) et la
   poussée forcée (422) sur la branche par défaut ; l'App ne peut pas
   approuver sa pull request (422). Un brouillon s'ouvre et se sort du
   brouillon par l'API.
3. **Lire les règles** : `rules/branches/<branche>` donne les règles qui
   s'appliquent et le nombre d'approbations ; un ruleset dit si l'App le
   contourne (`current_user_can_bypass`). La liste de ceux qui contournent
   et la protection classique ne sont pas lisibles : l'hôte vérifie les
   rulesets, et dit qu'une protection classique ne lui suffit pas.
4. **Workflows** : refusé (403) dès la création du commit.
5. **Auteur d'un commentaire** : son droit sur le dépôt et son genre
   (humain, bot, App) se lisent. L'App commente une pull request sans la
   permission issues.
6. **Réécrire une branche publiée** : accepté en forçant. **L'App peut
   forcer toute branche qu'aucune règle ne protège** : la limite aux
   branches `agent/…` tient au code de l'hôte.
7. **Lecture et poussée par git** avec un jeton de l'App : marchent.
8. **Création par description préremplie** : non essayée ; remplacée par
   le lien prérempli de 4.1, plus simple (aucun retour vers forge, la clé
   ne passe que par l'humain).
9. **Limites** : 64 appels pour tous les essais, sur 5000 par heure.

Non essayé : reprendre un commit poussé par un autre (les appels sont ceux
de l'essai 6 ; reste la logique de l'hôte).

## 6. Approches écartées

- **Une clé de déploiement en écriture.** Elle pousse, mais n'atteint pas
  l'API : elle n'ouvre pas de pull request, ne lit ni les commentaires ni la
  CI. Et elle pousse sur la branche par défaut si rien ne la protège.
- **Un jeton à permissions fines.** Mêmes droits que l'App, mais il vit
  jusqu'à un an, appartient à un compte (un bot à créer et à inviter chez
  chaque client), et ne se retire pas d'un clic.
- **Un fork, comme l'ancien modèle.** La garantie « ne peut pas fusionner »
  ne dépend d'aucune règle du dépôt, mais il faut un compte de bot, un fork
  par dépôt, et les piles de pull requests n'y passent pas
  (la-fabrique-ai/runtime#123).
- **La publication dans le container du Pilote, sous un autre
  utilisateur.** Deux utilisateurs d'un même système sont une cloison
  mince face à un agent qui lit du texte hostile, et c'est une exception à
  « aucun identifiant dans un container ».
- **Une App de La Fabrique que chaque client installe.** Sa clé ouvrirait
  les dépôts de tous les clients.

## 7. Découpage proposé

Chaque partie livre quelque chose qui marche seul.

1. Les essais du point 5, et leurs constats écrits.
2. L'App et sa clé : le guide, le compte à part, la clé sur l'hôte, le
   réglage par dépôt, la vérification de la règle du dépôt. Rien n'est
   encore publié.
3. La publication : le service, ses contrôles, les commits par l'API, les
   pull requests en brouillon, le refus de `forge ship`.
4. Le retour : la fusion, la relecture par le droit d'écriture, la CI et sa
   borne.
5. La bascule du dépôt Runtime, et la recette.
6. Un ticket à part, lancé dès maintenant (décision du mainteneur, le
   16 décembre 2026) : le retrait de l'ancien modèle.

## 8. Ce qui reste au constructeur

- Le nom du réglage du dépôt et sa forme dans la config.
- Où le service tourne (une unité systemd à part ou l'API de l'hôte sous un
  autre compte), tant que seul son compte lit la clé.
- La fréquence de lecture de GitHub, dans les limites de l'API.
- Le journal de ce que le service a publié et refusé, et où il se lit.
- Le nettoyage des branches `agent/…` après la fusion.

## 9. Fichiers critiques, sécurité, tests

- Tout ce que cette spec ajoute tient une frontière de sécurité : le
  service de publication, la lecture des commentaires, la clé. Chaque
  changement se dit dans le compte rendu, passe par `security-reviewer`
  (sa ligne de verdict seule est publique) et demande une relecture
  humaine. `docs/security-principles.md` gagne ce que l'hôte fait
  maintenant en écriture, et pourquoi.
- Tests, selon la règle du dépôt : un test par voie d'entrée de chaque
  refus du service (règle 1) ; la demande de l'orchestrateur et ce que
  l'hôte lit de GitHub (règle 2) ; les transitions publié, CI rouge,
  changements demandés, fusionné, et la borne des essais (règle 3) ; rien
  n'est poussé après un refus (règle 4).
- Documentation, dans la même pull request que chaque changement :
  `docs/project.md`, `docs/tickets.md`, `docs/commands.md`,
  `docs/reading.md`, `docs/install.md`, `docs/troubleshooting.md`, les deux
  README pour la présentation du mode.
