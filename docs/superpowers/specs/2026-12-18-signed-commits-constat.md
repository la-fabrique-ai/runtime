# T-74.1 — Constat : l'équipe reprend les commits signés

Constat sans code, lu sur `origin/main` au commit `d10dcf7f`. Il répond aux cinq
points de « À vérifier d'abord » du brief `l-equipe-reprend-les-commits-signes.md`
et à ce que fait déjà le relais. Rien n'a été lancé : tout est de la lecture, sauf
mention. Les `chemin:ligne` sont ceux de ce commit.

## 0. Ce qui change le plan (à lire d'abord)

1. **Le miroir d'origine ne porte pas `agent/*` au niveau 2.** Le brief dit que les
   branches `agent/*` signées « y arrivent déjà » (`host/src/services/git/mirror.ts:151`,
   `+refs/heads/*`). C'est vrai aux niveaux 1 (clé de déploiement) et 3 (agent SSH
   transmis). Au niveau 2 (la machine de l'humain lit GitHub avec `gh` et pousse au
   miroir), l'hôte **refuse** `agent/*` à la réception (`host/src/services/git/mirror.ts:258-278`,
   `receive.hideRefs=refs/heads/agent/`), la poussée de la machine les retire avant
   d'envoyer (`workstation/src/services/git/mirror-push.ts:152-158`), et `dropAgentRefs`
   (`mirror.ts:286-295`) efface celles d'un miroir qui descend au niveau 2.
   Conséquence : au niveau 2 l'hôte **ne peut pas** vérifier « commit signé dans le miroir,
   sur la branche livrée » ; la correspondance ne s'y aligne pas.
   Rien à demander pour autant : aucune clé ni aucun droit de plus n'est nécessaire aux
   niveaux 1 et 3, et au niveau 2 le repli (la comparaison de changements, §3) reste.
   Faire entrer `agent/*` signées au niveau 2 serait lever une règle de sécurité de la
   réception (`hideRefs`) : une décision de l'humain, **hors de ce ticket** ; le compte
   rendu la lui signale.
2. **La signature fait entrer un en-tête `gpgsig` dans la branche de l'équipe**, et le
   replacement de l'hôte le refuse : `parseCommit` rend `null` pour tout en-tête autre
   que `tree/parent/author/committer` (`host/src/services/git/replay.ts:92-93`, la
   ligne de suite d'une signature commence par une espace et tombe dans la même
   branche), donc `odd-commit` et un agent mobilisé. Une fois alignée, la seconde
   branche d'une pile ne se replace plus sans agent. **T-74.4 doit faire laisser tomber
   l'en-tête `gpgsig` (et ses lignes de suite) au rejeu** (le commit rejoué est de toute
   façon non signé, `forge ship` le re-signe) : à nommer au relecteur de sécurité.
3. **Le replacement de la branche au-dessus d'une branche fusionnée est refusé avant
   même le rejeu.** Une fois le bas fusionné, il sort de la pile et la base de la
   suivante devient `origin/<b>` (`containers/control/src/orchestrator/rule.ts:72-91`) ;
   la fiche de la branche garde la base de son dernier `assign`
   (`host/src/container-api/missions.ts:1158`, seul appelant de `recordBranch`), soit
   `agent/<bas>`. `refuseReplace` répond alors « its base is agent/<bas>, not origin/<b> »
   (`missions.ts:1877`), `replaceFrom` y voit une `HostError` et renvoie la branche
   à un agent (`containers/control/src/orchestrator/tick.ts:1908`). Je n'ai pas rejoué
   le cas vécu ; c'est la première cause lue par le code, qui existe **avec ou sans**
   alignement. T-74.4 doit la couvrir (la fiche suit la base de la pile, ou le
   replacement accepte la base fusionnée sur preuve d'ascendance).
4. **L'alignement d'une branche déplace aussi sa fiche.** Au-dessus d'une branche
   alignée, `builtOn` (la pointe de la base au dernier rendu) est l'ancien commit non
   signé : `replayBranch` répond `base-not-ancestor` (`replay.ts:152-154`) dès que la
   branche du haut est alignée sur les commits signés. L'alignement met donc à jour,
   dans le même geste, `builtOn` des branches au-dessus (`setBuiltOn`,
   `host/src/services/git/branch-records.ts:79`).

## 1. À quel moment aligner

**Où ça tourne.** `forge ship` finit par `forge-host team shipped <ticket>` avec les PR
(`workstation/src/commands/git/ship.ts:220`) ; cette commande de l'hôte ne fait que
relayer un geste de l'humain au canal du contrôle (`host/src/commands/team/shipped.ts:20`,
`containers/control/src/orchestrator/channel.ts:924`). Le contrôle n'a aucun accès aux
miroirs ; l'hôte seul lit et écrit git (`replay.ts:1-19` pour le modèle : objets
d'abord, un seul `update-ref` avec l'ancienne valeur, sous `exclusive()`,
`missions.ts:947-963`). L'alignement est donc un **verbe de l'hôte appelé par
l'orchestrateur**, comme `replace`, et non un geste du poste.

**Recommandation (le défaut du Pilote tient, avec une précision).**
- `shipped` porte la liste ; le contrôle la **garde dans le ticket** (une note de
  l'orchestrateur, comme les lignes `commit <sous-tâche> <oid>` de
  `shared/src/ticket/merged.ts:21-40` : le connecteur ne change pas, le nombre de lignes
  est borné) et ne touche pas git.
- L'alignement se fait **au passage de l'orchestrateur** qui surveille déjà les piles
  `human-review` et `pr-review` (`tick.ts:2040-2105`, `watchStacks`), **avant** le
  contrôle d'ancienneté de la pile. Un seul passage fait les deux : il aligne ce qui se
  peut, relit la pile, replace le reste.
- Pourquoi pas à la fin de `forge ship` : le poste n'a aucune voie d'écriture vers le
  miroir d'équipe, et l'ajouter serait un droit de plus. Pourquoi pas seulement « quand
  l'hôte reçoit la liste » : aux niveaux 1 et 3 le miroir d'origine n'a la branche signée
  qu'à son prochain rafraîchissement (`refreshWithinMs`, `missions.ts:985`) ; la liste
  doit survivre à ce retard, donc rester dans le ticket et se retenter.
- Un passage où la branche signée n'est pas (encore) dans le miroir d'origine ne change
  rien et ne dit rien de plus qu'une ligne « en attente de la branche signée » (une fois,
  comme `noteOnce`). Au niveau 2 elle ne vient jamais : le repli reste (§0.1).

**Ce que l'hôte vérifie (rien n'est cru).** Pour chaque branche de la liste, dans
l'ordre de la pile, bas d'abord : (a) la branche de l'équipe n'est tenue par aucun
exécuteur (`refuseReplace`, `missions.ts:1867-1883`, et une clé de mission illisible
refuse) ; (b) la pointe de la branche de l'équipe est le dernier identifiant de l'équipe
de la liste (une branche qui a bougé depuis : liste périmée, rien ne bouge, §2) ; (c) le
dernier commit signé est dans le miroir d'origine **et** ancêtre-ou-égal de
`refs/heads/agent/<t>` ; (d) `rev-list` de la base à chaque côté donne le même nombre ;
paire `i` : mêmes arbres, dans l'ordre ; (e) la base de la branche signée est la base de
la branche de l'équipe (pour la branche du haut : la pointe signée de celle d'en
dessous, déjà alignée dans ce passage) ; (f) aucune paire manquante, aucun signé de plus.
Les objets signés entrent dans le miroir d'équipe par un `fetch` local de l'hôte
(`fetch.fsckObjects`, une branche), comme `replayBranch` le fait pour la base
(`replay.ts:126-127`). Puis `update-ref` avec l'ancienne valeur, `builtOn` mis à jour
(§0.4). Tout ou rien **par dépôt de ticket** : si une branche est tenue ou ne tient pas,
aucune ne bouge ce passage-là (sinon la branche du haut reste posée sur l'ancien commit
non signé de celle d'en dessous : `stackStates` la dirait périmée, `missions.ts:1975-2000`,
et le replacement la réécrirait, sans signature).

**Deux écarts de la liste au tout, à prévoir pour T-74.3.**
- **Le commit de spec.** `signStack` ajoute sur la branche du haut un commit signé
  « docs: spec of … » avec le trailer `Forge-Spec` (`workstation/src/services/git/replay.ts:165,
  233-257`) : un commit signé que l'équipe n'a pas. « Aucun commit signé en trop »
  prise à la lettre refuserait toute livraison avec spec. L'alignement doit se faire sur
  **le commit signé apparié à la pointe de l'équipe**, qui est un ancêtre de la branche
  de GitHub ; le commit de spec reste sur GitHub seulement. C'est ce que `ship-plan.ts`
  sait déjà lire (`forgeOwn`, lignes 121-126, 232).
- **Les commits d'un autre sur GitHub** (`foreign`, `ship-plan.ts:136-143`) : même
  chose, ils sont après le commit apparié, jamais pris dans l'alignement.

**Livraison arrêtée au milieu.** Aujourd'hui `forge ship` signe tout (une suite,
`ship.ts:158`), puis alterne poussée et PR branche par branche (`ship.ts:167-205`) ; un
arrêt dit ce qui est parti (`saidLeft`, `leftOver`, `ship.ts:236-277`) mais ne garde pas
les signés (« what was signed is not kept », `ship.ts:164`) : relancer re-signe ce qui
n'est pas parti, avec des identifiants **nouveaux** (`git cherry-pick -S` écrit la date
du committer du moment : `workstation/src/services/git/replay.ts:159-162`, alors que le
relais, lui, garde les dates et donne les mêmes identifiants, `contributor/src/relay/replay.ts:66-73`).
Conséquence pour la liste : celle d'une première passe ne vaut pas pour la deuxième. La
liste ne doit donc pas être une mémoire du poste ; elle se **reconstruit** à chaque
livraison par position et arbre : `limit..signé` et `limit..équipe`, deux à deux, avec le
même contrôle que celui de l'hôte. C'est vrai pour une branche déjà poussée par un
arrêt précédent (elle n'est pas re-signée, `ship-plan.ts:147-149`, mais sa liste se
rebâtit sur GitHub). La liste ne porte que les branches poussées au moment où
`shipped` part, c'est-à-dire, avec les trois temps (T-74.2), après la dernière poussée.
Un arrêt dans le temps 2 (poussées) ou 3 (PR) n'envoie rien à l'hôte : rien n'est
aligné, rien n'est faux.

## 2. Une branche replacée ou corrigée après sa livraison

La liste est liée à la paire (pointe de l'équipe, pointe signée) qu'elle décrit.
- **Corrigée** (`fix`, ou un agent ajoute des commits à la branche alignée) : la pointe
  de l'équipe descend de la pointe signée. Rien n'est à aligner pour les anciens commits
  (le même identifiant des deux côtés) ; la livraison suivante ne signe que les commits
  nouveaux, la liste ne porte qu'eux, et `ship-plan.ts` le voit par l'ascendance (§3).
  Un correctif repart du commit signé : `prepareBranchFrom` fait avancer le clone
  (`missions.ts:1479-1545`).
- **Replacée** (par le programme, `replay.ts:216`, ou par un agent) : tous les commits
  propres sont réécrits, sans signature, avec des identifiants nouveaux ; la pointe de
  l'équipe n'est plus un descendant de la pointe signée. L'ancienne liste ne vaut plus :
  l'hôte la refuse par (b) ci-dessus, sans rien déplacer (une branche qui n'a pas bougé
  depuis que la liste a été faite est la seule que l'on aligne), et le contrôle l'efface
  au `shipped` suivant. La livraison suivante rebâtit une liste, par la voie de
  réécriture (`rewrite` et son `lease`, `ship-plan.ts:127-145`), qui reste nécessaire.
- **Replacée avant d'être alignée** (une liste en attente, le miroir en retard) : même
  chose, la liste est refusée par (b) et devient sans objet.

## 3. Les règles de comparaison de `ship-plan.ts`

Constat : une branche **alignée** descend de (ou égale) la branche de GitHub (ou l'inverse
si elle a grandi). Une seule question d'ascendance remplace alors presque toutes les
règles ; elles restent pour tout ce qui n'a pas été aligné.

| Règle | Après l'alignement | Reste pour |
|---|---|---|
| `needsRewrite`, branche empilée : `below.changes` / la base signée n'est plus sous la branche (`ship-plan.ts:184-191`) | Inutile pour une branche alignée : l'ascendance dit si elle tient sur sa base | Branche replacée depuis sa livraison ; niveau 2 ; hôte ancien |
| `needsRewrite`, branche sur la base : « la base a bougé » (`:196-199`) | Idem | Idem |
| `needsRewrite`, première branche au-dessus d'une fusionnée, y compris `mergedSide` et les parents de fusion (`:205-228`) | Inutile quand la fusion se lit par l'ascendance (T-74.4) : c'est la partie qui a coûté quatre tours de revue | Fusion par écrasement ; branche replacée |
| `needsRewrite`, `cherry` et `forgeOwn` (`:230-236`) | Inutile : « GitHub a-t-il des commits que l'équipe n'a pas » = `rev-list tip..own` | Repli sans ascendance ; le commit de spec de forge (`forgeOwn`) reste utile |
| `planTask`, `git cherry` pour les commits à rejouer (`:147-149`) | Remplacé par `rev-list own..tip` quand `own` est ancêtre de `tip` | Repli |
| `planTask`, `onto` / `dropped` (`:151-161`) | `onto = own` (la branche grandit) | Repli |
| `notShipped` (`:252-262`) et l'écran « merged, skipped » (`ship.ts:121-130`) | Une branche dont la pointe est ancêtre de la branche par défaut est fusionnée : aucun `cherry` | Fusion par écrasement (aucun ancêtre commun) |
| `merges` : refus d'un commit de fusion (`:106-108`) | Inchangé | |
| `resolveBase`, `chainFor`, `prBaseFor`, `realStartsFrom` | Inchangés : ce sont des structures de pile, pas des comparaisons de commits | |

En clair : **la nouvelle règle passe en premier, l'ancienne reste telle quelle derrière**.
`planTask` essaie l'ascendance (`tip` égal ou ancêtre de `own` : rien à livrer ; `own`
ancêtre de `tip` : les commits au-delà, sans réécriture) et ne descend aux règles
actuelles que si aucune des deux ne tient. Rien ne se supprime dans ce ticket : le gain
porte sur ce qui est fusionné et sur ce qui n'a pas bougé, comme le brief le dit ; un
replacement réécrit les commits et le repli sert alors.

## 4. Ce que voit un agent dont la branche change d'identifiants

L'alignement n'a lieu que si aucun exécuteur ne tient la branche (§1(a)). Il ne se
fait donc jamais sous un agent qui travaille. Ce que les agents voient après coup :
- **Le distant `team`** (`host/src/services/project/provision.ts:823-824`) : `git fetch team`
  montre `team/agent/<t>` mis à jour de force vers le commit signé (mêmes arbres,
  autres identifiants). Le miroir d'origine (`origin`), lui, montrait déjà la branche
  signée aux niveaux 1 et 3.
- **Une reprise sur la même branche** (`prepareBranchFrom`, `missions.ts:1479-1545`) :
  le clone qui a **tout rendu** (sa branche est la réf `refs/forge/published/<b>`,
  `handedBack`, `:1496-1502`) repart de `team/<b>` par `switch -C`, **sans perte**
  (`:1517-1522`, `:1531-1537`). C'est le cas d'un correctif après revue.
- **Un clone qui porte l'ancienne branche non signée sans l'avoir rendue** (assigné
  puis arrêté par un `ask` sans commit, qui ne copie ni ne marque, `missions.ts:2052-2160`) :
  sa branche n'est ni ancêtre ni descendante de la pointe signée, et `handedBack` dit
  non : `diverged()` (« forge team abandon … »), un geste de l'humain pour un clone qui ne
  perd rien. **À corriger en T-74.3** (point 5 du brief) : l'hôte retient l'ancienne pointe
  de l'équipe de chaque branche alignée (une réf du miroir d'équipe, avec la liste) ;
  un clone dont la branche est cette ancienne pointe, ou en descend sans commit propre
  au-delà, repart de la signée ; un clone qui a des commits au-delà reste refusé, avec
  le message qui dit la reprise (cherry-pick).
- **Un rebase en cours dans un clone** : interdit par construction pendant l'alignement
  (la branche est tenue). Un dossier de rebase resté dans un clone libre est abandonné au
  prochain `assign` (`missions.ts:1456-1462`, `rebase --abort`).
- **Une QA** (clone détaché sur le haut de la pile, `missions.ts:1670`) : relue depuis
  `team` à chaque mission, rien à faire.
- **Un `done` depuis un clone resté sur l'ancienne chaîne** copierait de force
  (`copyToTeamMirror`, `missions.ts:2180-2195`, `+refs/heads/<b>`) et défairait
  l'alignement, sans perdre de contenu ; il n'arrive pas, parce que l'`assign` refuse ou
  remet d'aplomb le clone d'abord (ci-dessus). T-74.3 en garde un test.
- **Le poste de l'humain** : `forge fetch` ramène `refs/remotes/<équipe>/agent/<t>`
  aligné ; la branche de GitHub et celle de l'équipe sont la même, `forge ship` voit
  « rien de nouveau » par l'ascendance.

## 5. Plusieurs dépôts dans un ticket

- L'hôte est déjà par dépôt : les fiches sont par `(dépôt, branche)`
  (`branch-records.ts:59`), `stack` et `replace` nomment le dépôt
  (`missions.ts:942-963`), un miroir d'origine et un d'équipe par dépôt
  (`repoOriginMirror`, `repoTeamMirror`). Le nouveau verbe suit : un dépôt, une pile,
  une liste, un alignement tout-ou-rien par dépôt.
- `forge ship` ne livre qu'**un dépôt à la fois** : il ouvre le clone du premier dépôt de
  la pile (`workstation/src/commands/git/fetch.ts:33-49`) et refuse l'autre :
  `parseTicket` ne garde que la pile du dépôt demandé (`workstation/src/services/host/stack.ts:93-100`,
  « its stack is in … »). La liste de `shipped` est donc **celle d'un dépôt**, et doit le
  dire (`repository` dans la liste), sans quoi deux livraisons d'un même ticket dans deux
  dépôts se mélangeraient dans la note du ticket. Le contrôle garde une liste par
  `(dépôt, branche)`.
- Une livraison d'un dépôt n'attend ni n'aligne l'autre.

## 6. Ce que fait déjà le relais du mode contributeur

- `contributor/src/relay/client.ts:111-160` (`publishBranch`) : envoie un bundle, reçoit
  les commits signés, **aligne la branche locale sur la pointe signée** après avoir
  vérifié que **la pointe** a le même arbre (`:140-146`), puis `update-ref` avec l'ancienne
  pointe attendue (`:151-158`) ; si l'agent a commité entre-temps, il refuse et donne la
  recette qui replace les nouveaux commits (`git reset --keep` puis `cherry-pick`).
- `contributor/src/relay/replay.ts:66-102` (`replaySigned`) : recrée chaque commit avec
  ses arbres, ses parents mappés, ses identités **et ses dates** (mêmes commits ⇒ mêmes
  identifiants, la signature Ed25519 est déterministe), fusions conservées.
- Ce qu'il apporte au modèle : l'alignement par `update-ref` à valeur attendue (le même
  geste que `replayBranch`, `replay.ts:216`), et la leçon « mêmes dates ⇒ mêmes
  identifiants ».
- Ce qu'il **n'est pas** pour l'hôte : (1) la vérification est celle de la pointe, pas de
  chaque paire, de l'ordre, ni du nombre ; (2) c'est le clone du développeur lui-même
  qui avance, sans exécuteur ni pile ; (3) il ne connaît pas les fusions par ascendance
  ni les piles. Le verbe de l'hôte vérifie plus et ne doit pas en hériter la confiance.

## 7. Droit de plus ?

**Non.** L'hôte compare des arbres et déplace une réf de son miroir d'équipe, qu'il
écrivait déjà (`replay.ts`, `copyToTeamMirror`) ; il lit un miroir d'origine qu'il lit
déjà. Aucune clé de signature, aucun identifiant GitHub, aucun droit d'un conteneur, aucune
voie d'écriture nouvelle du poste. Le seul point qui toucherait une règle de sécurité est
le niveau 2 (§0.1), que ce ticket **ne change pas** : au niveau 2, rien ne s'aligne, le
repli reste, la livraison le dit. Pas de `forge-team ask`.

## 8. Conséquences pour les sous-tâches suivantes

- **T-74.2** (trois temps) : la liste se rebâtit par position et arbre (§1) ; un arrêt
  n'envoie rien ; une relance ne re-signe que ce qui n'est pas parti. Le commit de spec
  n'est pas une paire.
- **T-74.3** (liste vérifiée et alignement) : verbe de l'hôte appelé par le tick avant
  le contrôle d'ancienneté ; capacité nommée dans un `*.capabilities.ts` ; la liste
  dans une note du ticket par `(dépôt, branche)` ; alignement sur le commit apparié à la
  pointe (§1) ; `builtOn` des branches au-dessus mis à jour (§0.4) ; l'ancienne pointe
  retenue pour remettre d'aplomb un clone qui ne l'a pas rendue (§4) ; refus : exécuteur
  qui tient la branche, commit absent du miroir, arbres différents, commit de l'équipe
  sans paire, commit signé en trop, ordre différent, liste périmée.
- **T-74.4** (fusion, replacement) : l'ascendance d'abord, la comparaison en repli
  (§3) ; `gpgsig` au rejeu (§0.2) ; la base de la fiche de la branche au-dessus d'une
  fusionnée (§0.3) ; la preuve de bout en bout.
- **Fichiers critiques touchés par la suite** : `workstation/src/commands/git/ship.ts`,
  `workstation/src/services/git/` (`ship-plan.ts`, `replay.ts`), `host/src/container-api/missions.ts`,
  `host/src/services/git/` (`replay.ts`, `branch-records.ts`, `mirror.ts` si le niveau 2
  change), `containers/control/src/orchestrator/` (`tick.ts`, `rule.ts`).
