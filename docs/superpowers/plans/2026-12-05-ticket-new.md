# Créer un ticket depuis un écran : plan

Spec : `docs/superpowers/specs/2026-12-05-ticket-new-design.md` (décisions 96 à 98). Une PR depuis `origin/main`, ce plan en premier commit.

## Global Constraints

- Les décisions 84 à 98 sont posées ; une contradiction avec le code se signale avant de coder.
- Tests légers, ceux que la spec nomme : une création, son rejeu, deux envois croisés, une base refusée, `cancel --json` sur un ticket annulé et sur un ticket `done`. Chacun vu rouge avant le code.
- Le Pilote ne gagne aucun verbe : `new` n'existe que sur le canal réservé.
- Aucune valeur personnelle dans le dépôt.

## Contradictions relevées avant de coder

Aucune avec les décisions 84 à 95. Un point du code, signalé par le mainteneur : `forge team gesture` exige un id de ticket (`requireTicketId(r0.id)`, `cli/lib/commands/team.ts`, `gestureCommand`) ; `new` n'en a pas, et sa réponse porte l'id du ticket créé.

## Task 1 : le protocole (décision 96)

- `Ticket` gagne `gesture: string | null` et `createdBy: string | null` (`cli/lib/tickets/model.ts`), obligatoires dans le protocole comme `gesture` et `by` d'un commentaire au lot 4 ; `parseTicket` les vérifie (`isGesture`, `isLabel`).
- `createTicket` prend `gesture?` et `by?` (`connector.ts`).
- La base Markdown les écrit en lignes d'en-tête de `ticket.md`, `gesture` et `created-by`, seulement quand elles sont données ; absentes, elles se lisent `null` (décision 80). `setTicketStatus` garde déjà les lignes d'en-tête.
- `docs/connector.md` et la suite de conformité (`tests/tickets-conformance.test.ts`) : un ticket créé avec `gesture` et `by` les rend ; sans, `null`.

## Task 2 : le verbe `new` du canal réservé (décision 97)

- `HUMAN_VERBS.new = { need: ["title", "text", "gesture", "repository"], may: ["base", "by"] }`.
- Dans `run` :
  1. un ticket qui porte déjà ce `gesture`, de tout statut : rien n'est créé, `{already: true, ticket}` ;
  2. la base vérifiée par l'hôte comme une importation (`checkedBase`) : un dépôt non déclaré, vide, ou une branche absente du miroir est refusé avec sa phrase (`failed`) ;
  3. le ticket créé `todo`, priorité 0, avec `gesture` et `by`.
  Réponse : `{ok, ticket, already, phase: null, wake: false}`.
- Le titre : une ligne de `TITLE_MAX` octets au plus ; le texte : borné comme un texte du canal.
- La file : `handleChannel` passe `new` par une file à elle (une clé qu'aucun id de ticket ne peut prendre), pour que deux envois du même geste ne lisent jamais tous deux « aucun ticket ».
- `cancel` et `retry` répondent comme un geste, sans jamais réveiller : `cancel` → `{already, phase, wake: false}`, `done` refusé avec le code `phase` ; `retry` → `{cleared, already: cleared === 0, phase, wake: false}`. `forge team cancel` et `forge team retry` ne lisent que leur code et `cleared` : inchangés.
- Tests (`tests/orchestrator-ticket-new.test.ts`) : une création (son `gesture`, son `createdBy`, `todo`) ; son rejeu (`already`, le même id) ; deux envois croisés (un seul ticket) ; une base refusée (aucun ticket) ; `cancel` sur un ticket annulé (`already`) et sur un ticket `done` (code `phase`).

## Task 3 : la machine (décision 98)

- Sur l'hôte, `forge team gesture` accepte `new`, `cancel` et `retry`. Pour `new` : aucun id exigé ; `repository` rempli quand le projet n'en déclare qu'un, exigé quand il en déclare plusieurs ; la ligne porte le `ticket` de la réponse du canal.
- Sur la machine de dev :
  - `forge ticket new --title <t> --body-file <f> --gesture <id> [--repository <n>] [--base <b>] [--by <nom>] [--json]` ;
  - `forge cancel <ticket>` et `forge retry <ticket>` passent par `forge team gesture` avec `--json` ou `--by`, inchangés sinon ; `forge cancel --json` exige `--yes` ;
  - `sendGesture` accepte une réponse sans id de requête (celle de `new`) ;
  - `cli/forge.ts` : `--title`, `--repository`, `--base` s'ouvrent à `ticket new` ; `--json` et `--by` à `cancel` et `retry` ; l'aide et `side.ts`.

## Task 4 : les lectures

- `createdBy` dans la ligne d'un ticket (verbe `tickets` du canal, donc `forge tickets --json`) et dans `ticket` de `forge ticket <id> --json` ; le lecteur de la machine de dev l'accepte absent (un hôte d'avant), `null` ou une étiquette. `gesture` n'est pas lu.
- Le texte de `forge ticket` dit « created by <nom> » quand il y en a un.

## Task 5 : les docs

`docs/reading.md` (`createdBy`, le geste `new`, `cancel` et `retry` en `--json`), `docs/commands.md`, `docs/tickets.md`, `CLAUDE.md`.

## Review Focus

- Deux `new` du même geste, croisés : un seul ticket.
- Un `new` qui échoue sur la base ne laisse aucun ticket.
- `forge cancel` et `forge retry` sans les options nouvelles : mêmes mots, mêmes codes de sortie.
- Le canal du Pilote ne connaît pas `new`.

## Vérification

`npm run check`, `npm test`, `FORGE_INTEGRATION=1 npm run test:integration` sur la tête publiée.
