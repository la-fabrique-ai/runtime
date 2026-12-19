# T-58 : qui lit les clones des exécuteurs, et ce que cela coûte

Constat, sans code (T-58.1). Il garde ce que le ticket a établi avant de toucher `clearStaleLocks`.

## Qui appelle `cloneStates` (`host/src/container-api/missions.ts:1102`, un `git status` par clone, `STATUS_MS` 8 s)

1. `executorSession`, `missions.ts:1516` : le verbe `status` de l'API de l'hôte, **seulement pour un exécuteur libre** (sans mission, session non `unknown`). L'orchestrateur le lit à chaque tour (`containers/control/src/orchestrator/tick.ts:607`, `host.status()`) et dans les gestes d'événements (`onAsk` `tick.ts:1277`, `tick.ts:1111`, `1173`, `1260`, `1314`, `containers/control/src/orchestrator/channel.ts:693`, `1077`, `1142`). `status` ne passe pas par `exclusive()` : il tourne en même temps qu'un `assign`.
2. `memberStatuses`, `workstation-api/reads.ts:71` : seulement quand `warn !== null`, donc `forge team status` (`commands/team/status.ts:65`), avec ou sans `--quick`. `--quick --json` est aussi ce que lancent `forge team up` / `summary` / `project apply` (`workstation/src/commands/team/up.ts:13`, `summary.ts:31`, `apply.ts:43`).
3. `handBack`, `missions.ts:1710` : `done` et `ask`, l'état réel, une fois par rendu.

**Écart avec le brief** : la console ne passe pas par là. Son verbe `status` (`workstation/console/engine/forge.ts:61`, `:105`) est `readStatus` (`reads.ts:106`), qui appelle `memberStatuses(ctx, p, null)` : avec `warn === null`, `cloneStates` n'est pas lu. La console ouverte ne lance aucun `git status` de clone. Elle ne change pas la cause du défaut (le garde prend le `git status` de forge pour un git) : l'appelant qui compte est le tour de l'orchestrateur.

## Cadence, sur trois exécuteurs, N dépôts, `E` exécuteurs libres

- Console fermée ou ouverte, sans `forge team status` : un tour (sa durée plus `--poll-seconds`) (10 s par défaut, `containers/control/src/orchestrator.ts:56`) lit `status` une fois : `E × N` `git status` par tour, soit 3 × N toutes les 10 s si les trois sont libres (un exécuteur occupé, ou `unknown`, n'en reçoit pas). Les gestes d'événements d'un tour (`ask`, rendu, QA) relisent `status` : un `status` de plus chacun.
- Console ouverte : même chose, rien en plus (voir l'écart ci-dessus). Un `forge team status` à la main, ou le `--quick` d'un `team up` ou `summary`, ajoute `E × N` `git status` par appel. La surveillance de T-48 (`silent`, `unreturned` du tour) ne lit pas les clones : aucun `git status` de plus de ce côté.

## Durée d'un `git status`

Mesuré ici (VM de 7 cœurs, ~930 fichiers suivis, `git --no-optional-locks status --porcelain --untracked-files=no`) : 44 à 52 ms à vide ; 220 à 416 ms avec 14 boucles actives (charge > cœurs). Le brief mesure 1 à 2 s sur l'hôte à 7-8 de charge pour 8 cœurs, avec des clones plus gros et le coût d'un `incus exec`. Le git de ps (`comm=git`) y est présent 4 échantillons sur 10 sur un exécuteur libre : cohérent avec `E × N` `git status` de 1-2 s toutes les 10 s, soit 10 à 20 % du temps par clone.

## Le défaut se reproduit sans console

Oui, par construction : le tour de l'orchestrateur lit `status` d'un exécuteur libre (`missions.ts:1516`), et l'`assign` qu'il décide ensuite lance `clearStaleLocks` (défini `missions.ts:1001`, appelé `missions.ts:905`, `ps -u 1001 -o comm=` refuse sur tout `git`, `:1006-1010`) pendant qu'un `git status` d'une lecture d'un autre appelant (un second `status` d'événement, un `forge team status`) tourne. Une lecture et une préparation ne s'excluent nulle part. Trois refus de suite : `PREPARE_FAILURES_ASIDE = 3` (`tick.ts:143`) met l'exécuteur de côté `PREPARE_ASIDE_MS` (15 min, `tick.ts:144`). Non reproduit ici : pas d'Incus ni d'orchestrateur dans cette VM, seulement lu dans le code et mesuré en `git status`.

## Borne proposée de l'état gardé (point 4)

**5 s** : au plus un `git status` par clone toutes les 5 s pour les appelants de l'hôte qui lisent l'état d'un exécuteur libre (les 10 s du tour de l'orchestrateur la dépassent, donc le tour lit toujours un état frais, mais ses événements et les `forge team status` du même instant resservent). Raisonnement : assez courte pour que « libre et propre » ne mente pas plus longtemps que le tour ne l'ignore déjà ; assez longue pour couvrir les rafales d'un même tour. Jamais gardé : préparation, `done`/`ask`, libération (état réel). Un clone `dirty` ou `unreadable` ne se garde pas : la lecture suivante le relit.

## Ce qui n'a pas pu tourner

Ni orchestrateur, ni Incus, ni exécuteur libre dans cette VM : la cadence et la collision se lisent dans le code, la durée du `git status` se mesure sur un clone de ce dépôt, pas sur l'hôte chargé du brief.

## `ps -o etimes=` dans un exécuteur (doute sur lxcfs, levé)

Le doute : lxcfs, qui présente `/proc` du container, pourrait fausser l'âge d'un processus que `ps -o etimes=` lit, donc le garde qui compte sur cet âge. Vérifié par l'humain sur l'hôte réel, en lecture seule, dans un exécuteur en VM et dans un container : `ps -o etimes=` rend le bon âge (un `sleep 2` est lu à 2 s). Le doute n'est plus ouvert : l'âge lu par `ps` se fie.

## Conclusion

La cause du brief tient (le garde prend le `git status` de forge pour un git, rien ne l'en distingue ni ne l'exclut) ; seul l'appelant « console » est faux. Pas de `forge-team ask`.
