# Format d'échange unifié avec le Studio : la partie du runtime

- **État :** décisions D1 à D9 tranchées par le propriétaire le 25 décembre 2026 ;
  développement autorisé par lui le même jour.
- **Source :** la spécification commune vit dans le dépôt du Studio
  (`docs/superpowers/specs/2026-12-25-format-echange-studio-runtime-design.md`).
  Ce document en reprend ce qui lie le runtime ; en cas d'écart, la
  spécification commune l'emporte.
- **Cas de conformité :** `2026-12-25-studio-exchange-format-vectors.json`, à
  côté de ce fichier, partagé mot pour mot avec le Studio. On ne le modifie pas
  ici : un cas jugé faux se signale, il ne se corrige pas d'un seul côté.

## Objectif

Le Studio et le runtime échangent des fichiers Markdown sous une seule forme :
un en-tête de variables entre deux lignes `---`, puis le texte.

- **Le JSON fait foi** pour les variables obligatoires (identifiant, révision,
  type, titre), dans les deux sens (D1).
- **Le Studio fournit en plus le fichier prêt à écrire** (`document`). Le
  runtime l'écrit tel quel ; il ne fabrique plus les lignes `studio-`.
- **Les lignes `studio-` d'un fichier sont un reflet**, pour les agents et les
  personnes qui le lisent. Le runtime ne les relit jamais comme source.

## Le format

```markdown
---
studio-id: 7f3a9c1e-…
studio-type: brief
studio-title: Ressaisie des pièces au greffe
---
## Contexte

Les greffiers ressaisissent à la main…
```

La grammaire exacte est le tableau `grammar` du fichier des cas de conformité :

- le texte commence par la ligne `---` ;
- puis zéro, une ou plusieurs lignes d'en-tête, chacune finie par `\n` ;
- puis une ligne fermante `---`, suivie de `\n` ou de la fin du texte ;
- tout ce qui suit est le corps, gardé à l'octet près (il peut contenir des
  lignes `---` et des `\r`) ;
- une ligne d'en-tête est `clé: valeur`, ou `clé:` en fin de ligne (valeur
  vide) ;
- la clé va jusqu'au premier `: ` ; elle n'est pas vide, ne contient pas `:`,
  ne commence ni ne finit par une espace ;
- la valeur est une chaîne brute : ni guillemets, ni échappement, ni rognage ;
  une valeur composée est du JSON sur une ligne ;
- un `\r` dans l'en-tête, une clé répétée, une ligne qui n'est pas
  `clé: valeur`, une ligne fermante absente : refus ;
- l'écriture donne `clé: valeur` (une valeur vide s'écrit `clé: `, avec
  l'espace), dans l'ordre donné.

Ce n'est pas du YAML, et aucune compatibilité YAML n'est promise.

Les clés `studio-` appartiennent au Studio. Les autres appartiennent à celui qui
tient le fichier : dans un ticket du runtime, `id`, `status`, `priority`,
`repositories`… Une clé `studio-` inconnue est conservée et ignorée.

## Les décisions, telles qu'elles lient le runtime

- **D1 — transport.** Les champs JSON restent validés comme avant et font foi.
  Le runtime garde son relevé des briefs (`studio-briefs.json`) : un brief seul,
  sorti de son dossier, ne suffit pas à se resynchroniser.
- **D3 — fichiers du runtime.** Lire les deux formes, écrire la nouvelle, sans
  réécriture en masse : un fichier ancien garde sa forme jusqu'à sa prochaine
  écriture. Une réécriture en masse changerait la date des tickets, qui est
  celle de leurs fichiers.
- **D4 — titre, description, priorité après l'import.** La copie du runtime ne
  bouge pas après l'import. Les lignes `studio-title`, `studio-priority` et
  `studio-status` suivent le Studio et rendent l'écart visible, sans rien
  écraser.
- **D5 — priorité.** Le Studio passe à l'échelle du runtime : 0 aucune,
  1 urgente, 2 haute, 3 moyenne, 4 basse. Le runtime retire ses deux
  conversions `5 - n`, à l'import et à l'export.
- **D6 — `studio-origin`.** Reste écrite par le runtime, depuis sa
  configuration : c'est l'adresse à laquelle il a choisi de faire confiance.
  Elle n'est jamais prise dans un en-tête reçu.
- **D8 — Studio trop ancien.** Pas de repli sur l'ancienne lecture : si une
  réponse ne porte pas `document`, le runtime le signale et ne synchronise pas.
- **D9 — qui voit les lignes `studio-` d'un ticket.** Le Pilote seulement
  (`forge-team ticket`). La consigne de l'exécuteur ne change pas.

## Ce qui change

1. **Lecteur commun** (`shared/src/ticket/envelope.ts`), écrit à la main : il
   lit l'enveloppe et l'ancienne forme (les lignes d'en-tête dès le premier
   octet, jusqu'à la première ligne vide, clés en `[a-z][a-z-]*`), et n'écrit
   que l'enveloppe. `containers/control/src/tickets/header.ts` s'appuie dessus ;
   dans un fichier de la base des tickets, une clé reste en `[a-z][a-z-]*` sous
   les deux formes, et une clé inconnue bien formée est gardée à sa place.
2. **Écriture** (D3) : `ticket.md`, les sous-tâches, les demandes, les
   commentaires, les passages, la préparation, les versions et les reçus
   d'import sortent dans l'enveloppe à leur prochaine écriture.
3. **Priorité** (D5) : plus de conversion dans `studio/bridge.ts` ni dans
   `studio/export.ts`.
4. **Tickets du Studio.** La liste et le détail sont demandés avec
   `format=document`. Le Studio ajoute `item.document` au détail (l'en-tête et
   la description) et un `document` à chaque ligne de la liste (l'en-tête
   seul). Les champs JSON sont validés comme avant. Les lignes `studio-` de
   `ticket.md` sont copiées de l'en-tête reçu, à chaque passe : une clé
   `studio-` inconnue est copiée, une clé qui n'est pas `studio-` ne l'est
   jamais, `studio-origin` non plus. L'identifiant et la clé de l'en-tête
   doivent être ceux du JSON ; le sprint et le rang gardent leurs contrôles. Le
   reçu d'import est le même fichier que le ticket à sa création. Seul
   l'en-tête d'une ligne dont le ticket est tenu est lu ; celui d'une tâche à
   importer se lit dans son détail. Une réécriture de `ticket.md` qui ne change
   que des lignes `studio-` garde la date du fichier : la date d'un ticket est
   celle de ses fichiers, et ce n'est pas un changement du ticket (D3).
5. **Briefs.** `GET /api/v1/specs/{id}?format=document` rend `node.document`,
   que l'hôte écrit tel quel dans le jeu.
   - Le relevé reste la source de l'identifiant et de la révision ; un fichier
     se reconnaît par son chemin, jamais par son `studio-id`.
   - Avec `document`, le Studio ne rend pas `node.content` ; un dossier ou un
     diagramme n'a pas de `document`. Son absence ne dit « Studio trop ancien »
     que pour un document de texte.
   - À l'écriture, le runtime envoie `{ document: <le fichier>, revision }` et
     écrit dans le jeu le `document` rendu. Le Studio n'ignore l'en-tête reçu
     que s'il se lit et porte une clé `studio-` ; sinon tout le texte est le
     corps.
   - Un en-tête qui ne se lit plus est lu comme le Studio le lit
     (`damagedHeaderBody` chez lui, `bodyOf` ici) : marque d'ordre d'octets
     ignorée, `\r\n` en fin de ligne, barrière `---` avec espaces en fin. Deux
     barrières, entre elles seulement des lignes d'en-tête (vides, `studio-`,
     `clé: valeur`) dont une ligne `studio-` : le corps suit la seconde. Sinon,
     une barrière suivie de lignes `studio-` : la barrière et ces lignes
     partent. Sinon tout est le corps. Un écart voulu : ici une ligne `studio-`
     a la forme `studio-clé: valeur`, quand le Studio se contente du préfixe ;
     là où les deux lectures diffèrent, le runtime envoie son corps sous un
     en-tête neuf, que le Studio ignore à coup sûr (`documentToSend`).
   - L'en-tête qu'on écrit dans un brief ne porte que des lignes `studio-`
     (`studioHeaderOf`) : chaque valeur une ligne de 1 024 octets au plus, sans
     caractère de contrôle ni caractère caché, l'en-tête entier en 8 192
     octets. Un `document` rendu avec un autre en-tête n'est pas écrit : c'est
     un problème de ce document.
   - Avant sa première écriture depuis son démarrage, la synchro s'assure que
     le Studio sert le format (un document déjà lu, sinon une ligne de la liste
     des epics) : un Studio d'avant ignorerait `document`.
   - Un changement local se juge sur le corps. Un en-tête effacé, abîmé ou
     recopié d'un autre fichier ne crée ni doublon ni blocage : il est
     régénéré à la passe suivante.
   - Une écriture qui ne change que l'en-tête n'est pas un changement du
     brief : aucun ticket lié ne s'arrête, le numéro de version ne monte pas,
     les liens et les options du brief suivent le nouveau hash. Le premier
     passage, qui ajoute les en-têtes aux fichiers existants, est de celles-là.
     Cela ne vaut que si l'en-tête écrit est un en-tête du Studio
     (`studioHeaderOf`) et que le fichier d'avant n'en avait pas ou en avait un
     de cette sorte : un en-tête d'une autre sorte, avant ou après, peut porter
     un texte que des agents liront, et l'écriture est alors un changement
     enregistré.
   - Un dépôt (`forge briefs push`) ne se juge pas sur l'en-tête non plus : un
     fichier reçu dont le corps est celui du fichier de l'hôte, quand celui-ci
     porte un en-tête du Studio, n'a pas changé, et l'hôte garde son fichier
     (`receive.ts`). Une écriture d'en-tête seul ne pose pas la marque « écrit
     par le Pilote » ; une marque déjà là suit le fichier.
   - Le relevé est gardé après chaque document : une passe coupée par un quota
     reprend à la suivante où elle s'est arrêtée.
   - Un fichier créé à la main, sans en-tête, est tout entier un corps ; il est
     créé dans le Studio avec `docType: "brief"` et reçoit son fichier en
     retour.
   - Un document de type diagramme (`docType: "diagram"`, `content` vide) garde
     son traitement d'avant : il n'est jamais écrit dans le jeu, et ne reçoit
     jamais le format.
6. **Pilote** (D9) : `forge-team ticket` montre la clé du Studio, le sprint, le
   rang, et l'état de la tâche dans le Studio (titre, priorité, statut).
7. **Consignes et documentation** : les lignes `studio-` d'un brief sont en
   lecture seule ; `docs/tickets.md`, `docs/project.md`, `docs/briefs.md`,
   `docs/reading.md`, `docs/connector.md`, et la note de mise à jour.

## Retour arrière

Un runtime ancien ne sait pas lire un fichier à `---`. Revenir à une version
antérieure suppose de restaurer la base des tickets sauvegardée avant la mise à
jour (`docs/updating.md`).

## Hors de ce chantier

Une commande de migration des fichiers existants ; la priorité et le statut
unifiés dans les lignes propres du runtime ; les propriétés du Studio dans la
consigne de l'exécuteur ; l'export des tickets locaux par le format ; les
diagrammes ; l'écriture d'un ticket par le format.
