# La console — Instructions pour l'agent qui touche l'écran

Lis d'abord [../CLAUDE.md](../CLAUDE.md) (règles du projet) et [../../docs/console.md](../../docs/console.md) (ce que la console fait). Ce fichier ne dit que ce qui est propre à l'écran.

## Ce qu'est l'écran
`screen/` est un **module de Herdr App** : du TypeScript de ce dépôt, installé par `install.ts` en `.js` (types retirés, chaque fichier à sa place, imports relatifs `./x.ts` réécrits en `./x.js`) dans `mods/console/`. L'app ne charge jamais de TypeScript. `screen/bar/` est un autre mod (`console-bar`), `forge-bar/` encore un autre. Le **moteur** (`engine/`) est un processus à part, hors de l'app : l'écran lui parle par des fichiers.

## Où vit le nouvel écran
`screen-next/` est **la nouvelle console** : un second module (`console-next`, sa disposition `console-next`, une seule pièce) à côté de l'ancien, sur le même moteur (voir [docs/console.md](../../docs/console.md), « The two consoles »). C'est lui qui reçoit le travail neuf, page par page ; `screen/` (l'ancienne) ne change pas, hors la bascule, et sera retiré entier. L'installation (`install.ts`) pose les deux modules et les deux dispositions ; la dernière choisie est gardée. Son code suit les règles ci-dessous, et celles-ci :
- **Les composants sont dans `shell/`**, qui dessine. `model/`, `store/` (ce que l'écran sait de la forge), `ticket/` (la page d'un ticket) et `you/` (« À vous ») sont **sans Herdr**. Les mots sont dans `words.ts`, les couleurs dans `theme.ts`.
- **Le client du moteur** (`engine/`) prend les noms de fichiers et les délais du protocole dans `shared/src/console-engine/files.ts`, que `engine/spool.ts` lit aussi ; `tests/console-next-engine-link.test.ts` lance les deux côtés sur un dossier.
- **Les clés partagées** (`shared-keys.ts`) commencent toutes par `next.` : **aucune lecture ni écriture d'une clé `console.*`**, qui sont celles de l'ancienne.
- **`init()` commence par `if (checking()) return;`**, sans effet dans un initialiseur de champ ; seule la copie qui dessine la page démarre le moteur.
- **Un texte d'agent** se montre en blocs, sans lien ni image (`ticket/document.ts`).
- **Les gestes offerts sont ceux que l'hôte renvoie**, et la bascule vers l'ancienne (`switch/`) n'ouvre que ce que sa liste fermée permet.
- **Livrer, relancer, accepter malgré le refus** ouvrent **un terminal** sur `forge ship` / `forge ticket <id> accept|relaunch` et ne signent ni ne poussent rien ; l'argv est celui du moteur, revérifié : forge, le verbe, la clé du ticket et l'alias de l'hôte, jamais un texte d'agent (`ticket/terminal-argv.ts`).

## Une dépendance du moteur, pas de l'écran : la recherche
La recherche approchée de la page « Tickets » (`engine/ticket-search.ts`, l'action `issues.search`) s'appuie sur **Fuse.js**, déclaré dans `workstation/package.json` à version exacte. Il est **dans le moteur** (un processus Node du poste, qui lit `node_modules`) et **jamais dans l'écran** : Herdr App ne charge que les fichiers du dossier de l'écran, qui n'importe aucun paquet (`screen-packages.txt` reste vide). L'écran envoie le texte tapé et reçoit des tickets classés avec leurs passages ; il ne sait pas qui a cherché. Les champs donnés à la bibliothèque sont une liste fermée (numéro, titre, nom du brief) ; la règle de la catégorie d'un ticket, que le moteur et l'écran partagent, est dans `shared/src/console-engine/ticket-category.ts`. Ne recopie jamais la bibliothèque, n'écris aucun algorithme de distance, et n'active pas sa syntaxe étendue sur le texte tapé.

## Le moteur lit le code (T-180.2, fichier critique)
`engine/git-read.ts` est le **seul** endroit où le moteur lance `git` dans le clone du mainteneur (`engine/code-read.ts` décide quoi lui demander ; actions `code.fetch` et `code.read`). Le code d'une branche d'agent est une donnée hostile : n'ajoute jamais un appel à `git` ailleurs dans le moteur, jamais par un shell, jamais avec une référence ou un chemin qui ne vient pas de `git-read.ts` (réf. complète vérifiée, id de commit donné à git, chemin après `--`). Un changement de ce fichier se dit dans le compte rendu, passe par `security-reviewer` et par une revue humaine ; `tests/console-code-boundary.test.ts` doit rester vert (il arme un vrai clone avec hooks, filtres et pilotes de diff). La découpe d'une diff et ses types sont dans `shared/src/console-engine/code-diff.ts`, que l'écran peut importer. Voir `docs/console.md`, « Reading the code ».

## Le manuel : dans l'installation, jamais copié
Herdr App écrit son manuel dans son dossier d'installation à chaque démarrage : `AGENTS.md`, `herdr.d.ts`, `gpui-kit.d.ts` (le dossier de `HERDR_APP_HOME`, celui de la console séparée : `~/.mc1` par défaut, voir `launch.sh`). **Relis-le avant d'écrire ou de changer un écran** : c'est la source de vérité. Sans l'app sur ta machine, tu ne l'as pas : dis-le dans ton compte rendu. Ne copie ni le manuel ni d'autres types dans le dépôt. `herdr-types/` est une copie de typage pour `pnpm run check` ; elle peut être périmée, et ce qu'elle dit ne l'emporte jamais sur l'installation.

## Ce que l'app interdit
Établi par le mainteneur sur Herdr App 0.1.21, macOS (le dépôt ne le prouve pas : relis le manuel de ta version) : pas de **HTML**, pas de **CSS**, pas de **vue web**, pas d'**API de Node** (`node:fs`, `process`, …), pas de **`setTimeout`** (les temporisateurs viennent du contexte de l'app). Un module peut importer d'autres `.js` de son dossier, sous-dossiers compris ; un import cassé est refusé avec le fichier et l'import fautifs.

## La règle de découpage (pour tout fichier neuf ou découpé)
- **Un composant par fichier**, dans **un dossier par sujet** de l'écran.
- **500 lignes au plus** par fichier neuf ou découpé (proposition de T-168 ; `main.ts` la dépasse et n'est pas encore découpé : ne le fais pas en passant, et ne l'allonge pas sans raison).
- **Le moteur donne les données et nettoie les textes d'agents** ; l'écran dessine, il ne nettoie pas.
- **Les mots de l'écran sont à un seul endroit.**
- **Ce qu'un écran peut importer.** *Ancien écran (`screen/`)* : aucune valeur hors de son dossier (un import de valeur vers `engine/`, `shared/` ou `../` casse l'installation ; `import type` et `herdr`, `gpui-kit`, `gpui-base` exceptés) ; ce qu'il partage avec le moteur y est écrit deux fois, avec un test qui compare. *Nouvel écran (`screen-next/`)*, que l'installation assemble en un seul `main.js` : son dossier, `shared/` (hors ce qui atteint `node:*`), les paquets de la liste fermée `screen-packages.txt` (vide aujourd'hui) et les modules de l'app (`herdr`, `gpui-kit`, `gpui-base`) ; jamais `engine/`, jamais `node:*`, jamais un autre projet. Ce que l'écran partage avec le moteur se met donc dans `shared/`, une seule fois. La règle est tenue par l'assemblage et par `tests/console-screen-imports.test.ts`.
- **Demander un paquet** : une ligne de `screen-packages.txt` (`<nom>: <raison>`), relue comme un fichier critique, avec sa raison, sa version fixée (exacte) dans `package.json`, sa licence (compatible AGPL-3.0) et les protections de pnpm tenues (`pnpm-workspace.yaml` ne se desserre pas) ; chaque paquet qu'il importe à son tour a sa propre ligne. Le relecteur de sécurité (`security-reviewer`) passe, et la ligne se dit dans le compte rendu.
- **Lire une erreur d'assemblage** : l'installation échoue avec `fichier:ligne: import "x" refusé : pourquoi` et la chaîne des imports (`main.ts → shared/a.ts → shared/b.ts → node:fs`) : c'est le dernier maillon qu'il faut changer (sortir ce que `shared/` y tire, ou une ligne de la liste). Le module assemblé n'est pas minifié et chaque fichier source y est annoncé par une ligne `// chemin` : une erreur de l'app y mène à la source. Sans `rolldown` (`pnpm install`), l'installation le dit et n'écrit rien.
- Un import relatif s'écrit `./x.ts` dans la source (Node et `tsc` le résolvent) ; l'installation le réécrit.

## Ce qui se teste d'un écran
**L'écran de la console** : ses tests (`tests/console-screen.test.ts`, `workstation/tests/console-*.test.ts`) testent un modèle de vue. L'état de l'écran après un événement est une machine à états (raison 3) et reste ; les mots, l'ordre des libellés et la mise en page relèvent de l'aspect d'un écran et s'en vont.

## Vérifier : `herdr-app check`
`pnpm run check:module` (`check-module.sh`) installe l'écran et la barre dans un dossier jetable et lance `herdr-app check` sur chaque mod. Il charge le module une fois, sans fenêtre, et lance `init()` pour de bon : `init()` de l'écran commence par `if (checking()) return;`, **garde cette ligne** (et ne mets aucun effet de bord dans un initialiseur de champ ni au niveau du module).
- **Sans `herdr-app`** il écrit « non lancée : herdr-app est absent » et sort avec 0 : ce n'est **pas** un succès, dis « non lancée » dans ton compte rendu. Un échec sort avec 1 et reprend la cause de l'app.
- **Ne prouve pas** : la mise en page, les états suivants (après un clic, une réponse du moteur), l'aspect, un poste ou un thème autre. L'app dessine le module une fois **sans propriétés** : un `props()` non nul supposé dans `render()` échoue ici (la barre de `screen/bar/` s'en protège).

## Regarder : `herdr-app shot`
`herdr-app shot <fichier.png>` enregistre la fenêtre de l'app **qui tourne** (même couverte). La commande du dépôt :

`sh workstation/console/shot.sh console <état> [dossier]` lance une **console de test** (dossier d'installation jetable, écran du clone, moteur d'exemple `sample/`, tickets d'exemple : ni forge, ni hôte, ni jeton, jamais ta console ni ton `HOME`), sur un écran virtuel (`xvfb-run`), prend la capture et **écrit le chemin du PNG sur sa dernière ligne** (≈ 7 s, 1280×820, ≈ 250 Ko). États : `sample/states.ts` (`issues`, `start`), ceux que `shared.json` fixe sans clic. Un état qui demande un clic (un ticket ouvert, une autre page, une boîte de dialogue) n'est pas atteignable : dis-le, ne le contourne pas. Sans `herdr-app` ou sans écran virtuel elle écrit « non prise : … » et sort avec 2 : pas d'image, pas de chemin. Les écrans que la console de test montre sont ceux d'**exemple** ; une capture n'est jamais de la console de l'humain.
- **Ne prouve pas** : un état autre que celui affiché, un autre poste, un autre thème (rendu logiciel sans GPU ici) ; une image n'est pas un test.

## Ce que ton compte rendu dit d'un changement d'écran
Dans « What was verified » : `check:module` **lancé ou non lancée** (et pourquoi : app absente), sur quel commit ; la **capture prise ou non** (écran et état) et **jointe ou non** (le chemin d'une image jusqu'à l'humain n'existe pas encore : dis qu'elle n'est pas jointe) ; ce que tu n'as pas pu voir (aspect, états suivants), dans « Needs your attention ». Ne dis jamais « vérifié » d'un aspect que personne n'a vu.
