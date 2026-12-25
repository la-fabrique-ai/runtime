# La console — Instructions pour l'agent qui touche l'écran

Lis d'abord [../CLAUDE.md](../CLAUDE.md) (règles du projet) et [../../docs/console.md](../../docs/console.md) (ce que la console fait). Ce fichier ne dit que ce qui est propre à l'écran.

## Ce qu'est l'écran
`screen/` est un **module de Herdr App** : du TypeScript de ce dépôt, installé par `install.ts` en `.js` (types retirés, chaque fichier à sa place, imports relatifs `./x.ts` réécrits en `./x.js`) dans `mods/console/`. L'app ne charge jamais de TypeScript. `screen/bar/` est un autre mod (`console-bar`), `forge-bar/` encore un autre. Le **moteur** (`engine/`) est un processus à part, hors de l'app : l'écran lui parle par des fichiers.

## Où vit le nouvel écran
`screen-next/` est **la nouvelle console** : un second module (`console-next`, sa disposition `console-next`, une seule pièce) à côté de l'ancien, sur le même moteur (voir [docs/console.md](../../docs/console.md), « The two consoles »). C'est lui qui reçoit le travail neuf, page par page ; `screen/` (l'ancienne) ne change pas, hors la bascule, et sera retiré entier. Son code suit les règles ci-dessous, en dossiers par sujet : `engine/` (le client du moteur, copie du protocole de `engine/spool.ts` : `tests/console-next-engine-link.test.ts` les compare), `switch/` (la bascule vers l'ancienne et la liste fermée de ce qu'on lui demande d'ouvrir), `shell/` (les composants de la coquille : rail, menu, en-tête, bande des messages), `model/` (un modèle de vue par composant, sans Herdr), `store/` (ce que l'écran sait de la forge, lu par le moteur ; sans Herdr : les listes, les détails des tickets « à vous », la ligne au Pilote, le dépôt d'un brief), `you/` (« À vous » : la table des raisons connues, les gestes offerts, les lignes ; sans Herdr), `state/` (largeurs, ordre qui tient, lecture qui garde l'affiché), `icons/` (les siennes), `theme.ts` (les couleurs), `words.ts` (les mots), `shared-keys.ts` (les clés partagées, toutes en `next.` : **aucune lecture ni écriture d'une clé `console.*`**, qui sont celles de l'ancienne). `init()` commence par `if (checking()) return;`, sans effet dans un initialiseur de champ ; seule la copie qui dessine la page démarre le moteur. L'installation (`install.ts`) pose les deux modules et les deux dispositions ; la dernière choisie est gardée.

## Le manuel : dans l'installation, jamais copié
Herdr App écrit son manuel dans son dossier d'installation à chaque démarrage : `AGENTS.md`, `herdr.d.ts`, `gpui-kit.d.ts` (le dossier de `HERDR_APP_HOME`, celui de la console séparée : `~/.mc1` par défaut, voir `launch.sh`). **Relis-le avant d'écrire ou de changer un écran** : c'est la source de vérité. Sans l'app sur ta machine, tu ne l'as pas : dis-le dans ton compte rendu. Ne copie ni le manuel ni d'autres types dans le dépôt. `herdr-types/` est une copie de typage pour `pnpm run check` ; elle peut être périmée, et ce qu'elle dit ne l'emporte jamais sur l'installation.

## Ce que l'app interdit
Établi par le mainteneur sur Herdr App 0.1.21, macOS (le dépôt ne le prouve pas : relis le manuel de ta version) : pas de **HTML**, pas de **CSS**, pas de **vue web**, pas d'**API de Node** (`node:fs`, `process`, …), pas de **`setTimeout`** (les temporisateurs viennent du contexte de l'app). Un module peut importer d'autres `.js` de son dossier, sous-dossiers compris ; un import cassé est refusé avec le fichier et l'import fautifs.

## La règle de découpage (pour tout fichier neuf ou découpé)
- **Un composant par fichier**, dans **un dossier par sujet** de l'écran.
- **500 lignes au plus** par fichier neuf ou découpé (proposition de T-168 ; `main.ts` la dépasse et n'est pas encore découpé : ne le fais pas en passant, et ne l'allonge pas sans raison).
- **Le moteur donne les données et nettoie les textes d'agents** ; l'écran dessine, il ne nettoie pas.
- **Les mots de l'écran sont à un seul endroit.**
- **Aucune valeur importée hors du dossier de l'écran** : un import de valeur vers `engine/`, `shared/` ou `../` casse l'installation (`workstation/tests/console-screen-imports.test.ts` le refuse, `import type` et `herdr`, `gpui-kit`, `gpui-base` exceptés). Ce que l'écran partage avec le moteur y est écrit deux fois, avec un test qui les compare.
- Un import relatif s'écrit `./x.ts` dans la source (Node et `tsc` le résolvent) ; l'installation le réécrit.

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
