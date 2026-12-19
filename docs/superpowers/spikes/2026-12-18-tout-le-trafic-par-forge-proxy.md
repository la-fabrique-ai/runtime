# Constat : tout le trafic sortant passe par forge-proxy

Ticket T-80, brief `tout-le-trafic-sortant-passe-par-forge-proxy.md` (décision de
principe du mainteneur, 18 décembre 2026). Un constat, sans code : rien du
produit ne change ici (ni la config du proxy, ni les règles réseau, ni un
conteneur, ni un hôte). La suite se décide avec le mainteneur sur ce document.

Lecture rapide :

| Question | Ce qui est vrai aujourd'hui | Recommandation |
|---|---|---|
| 1. Exécuteurs en VM | Le strict leur est refusé par prudence (« chemin par le proxy pas mesuré »), pas par une impossibilité mesurée ; l'ACL de la VM tient déjà contre un root | Passer les VM par le proxy avec une ACL stricte propre (proxy + API de l'hôte + DHCP), après une mesure sur une vraie VM |
| 2. Ce qui n'est pas du HTTP | Le proxy ne porte que HTTP et HTTPS (CONNECT 443) ; SSH:22, UDP, un outil qui ignore `HTTPS_PROXY` ne passent pas | **À décider par le mainteneur** (section « Décision à poser ») ; recommandé : tout le HTTP(S) par le proxy, le reste gardé en sortie directe mais journalisé par l'ACL |
| 3. Le journal | Squid écrit `access.log` : noms, heures, client ; pas de contenu ; la requête est coupée à `?` ; l'historique est de 2 à 3 jours ; `forge-host egress log` n'en lit que 200 lignes | Journal à format fixe sans chemin, rotation plus longue, lecture par conteneur avant la coupe |
| 4. Le coût | Le débit de squid n'est pas le goulot ; la panne du proxy, aujourd'hui sans effet sur le mode ouvert, couperait tout le monde, sans message qui nomme le proxy | Sonde du proxy dans le suivi de l'équipe + message d'agent qui le nomme |
| 5. Mise à jour | `forge update` ne met pas Incus à jour (`forge install` le fait) ; un hôte trop ancien n'a aujourd'hui qu'un NOTICE | Refus net au `setup` avec la marche à suivre ; migration par conteneur au prochain démarrage |

## Comment les essais ont été faits

- Cet exécuteur est une VM Incus jetable (Incus 6.0.5, `incus version` :
  `Server version: 6.0.5`). Aucun conteneur ni aucune VM Incus n'y a été
  créé pour ce constat.
- Squid 7.7 (paquet Ubuntu 26.04 `squid`, GnuTLS) a été installé dans cette VM,
  lancé avec la configuration que produit `squidConfig()`
  (`host/src/services/egress/proxy.ts:49`) pour un plan sur `127.0.0.1`, puis
  désinstallé (`apt-get remove --purge squid`, `pgrep squid` ne rend rien). Le
  script qui génère la configuration vit dans le dossier temporaire de la
  session, pas dans le dépôt.
- Une tentative de `incus network create` (pour lire un journal DNS de dnsmasq)
  est restée suspendue plus de deux minutes ; elle a été tuée, le réseau n'a pas
  été créé (`incus network list | grep -c t80net` rend `0`). Ce qui demandait
  cet essai est dit « non vérifié ».
- Les commandes et leur résultat sont cités à côté de chaque affirmation.
  Ce qui n'a pas pu être essayé est écrit **non vérifié**, avec la raison.

## État des lieux : qui sort par où aujourd'hui

| Instance | NIC / ACL | Chemin vers l'internet | Source |
|---|---|---|---|
| Conteneur en mode ouvert (le contrôle, les exécuteurs non stricts, le conteneur d'aperçu non strict) | profil `agent-forge`, ACL `forge-egress`, sortie par défaut `allow` | Directe (NAT du pont), sauf les plages privées rejetées | `host/src/services/incus/objects.ts:73-80`, `:114-127` |
| Conteneur en mode strict | NIC surchargé : ACL `forge-egress-strict`, sortie et entrée par défaut `reject` ; seuls `tcp` vers le proxy:3128 et `udp` 67 vers le pont passent | Seulement par `forge-proxy`, liste blanche | `objects.ts:237-249`, `host/src/services/egress/strict.ts:73-81` |
| Exécuteur en VM | profil `agent-forge-vm`, ACL `forge-egress-vm` (forge-egress plus un trou : tcp 7070 vers l'adresse du pont), filtrage MAC/IPv4/IPv6 | Directe, comme le mode ouvert | `objects.ts:130-188` |
| Conteneur relais (mode contributeur) | ACL `forge-relay`, défaut `reject` ; seulement tcp vers le proxy:3129 et `udp` 67 | Par `forge-proxy`, port 3129, GitHub seulement | `objects.ts:251-265`, `proxy.ts:41-47,81-85` |
| `forge-proxy` lui-même | ACL `forge-egress` + `forge-proxy` | Directe (c'est le seul point de sortie voulu) | `objects.ts:297-323` |
| Instance de construction de l'image (`agent-base`) | profil de l'exécuteur (conteneur ou VM) | Directe | `host/src/commands/runtime/image-build.ts:92-93` |

Le mode strict est donc aujourd'hui un **chemin** (ACL au niveau du NIC) et un
**filtre** (liste blanche de squid) à la fois. Le brief les sépare : le chemin
devient unique, le filtre dépend du mode.

Autres faits utiles pour tout ce qui suit :

- Le pont n'a pas d'IPv6 (`ipv6.address: none`, `objects.ts:66`), donc pas de
  sortie IPv6 à traiter.
- Les conteneurs parlent à l'hôte par une socket Unix ; seules les VM passent
  par TCP:7070 vers l'adresse du pont, avec `net` (pas de variable de proxy
  lue) (`containers/common/forge-team:30-47`, `objects.ts:24-28`).
- Squid ne connaît que l'adresse source d'une requête : `acl agents src <sous-réseau>`
  (`proxy.ts:63`). Il ne sait pas quel mode a un conteneur ; aujourd'hui c'est
  l'ACL du NIC qui le dit (un conteneur ouvert n'arrive jamais sur le port 3128,
  un strict ne peut pas en sortir).
- Le port du relais montre le motif à réutiliser : un port nommé
  (`http_port … name=relay`), une règle `http_access` propre au port, et une ACL
  de NIC qui n'ouvre que ce port (`proxy.ts:53-55,81-85`, `objects.ts:226-235`).

## 1. Les exécuteurs en VM

### Ce qui est vrai aujourd'hui

- `strict: true` est refusé avec `kind: "vm"` : `shared/src/config/project-config.ts:124-127`
  (`'false with kind "vm" (a VM executor cannot be strict)'`) ; la page le dit :
  `docs/executors.md:126`.
- La raison écrite dans le code (`project-config.ts:124`, « une VM où l'agent
  est root contournerait » le proxy) **n'est pas celle de la spec** : la spec de
  l'exécuteur en VM dit « le refus est moins cher qu'une frontière que personne
  n'a essayée : le spike n'a vu aucune différence entre une VM et un conteneur
  sous l'ACL stricte, mais le chemin par le proxy n'a pas été mesuré »
  (`docs/superpowers/specs/2026-12-11-vm-executor-design.md:313-316`).
- Ce que root dans la VM peut ou ne peut pas : la spec a mesuré qu'avec le
  filtrage `mac_filtering`/`ipv4_filtering`/`ipv6_filtering`, un root qui change
  sa MAC ou prend l'IP d'une autre instance n'atteint rien
  (`vm-executor-design.md:208-216` ; clés posées sur le NIC, `objects.ts:181-183`).
  L'ACL et le filtrage sont posés côté hôte (sur le port du pont), pas dans la
  VM : root ne les retire pas. Les variables d'environnement du proxy, elles,
  sont modifiables par root ; mais le code dit déjà qu'elles ne servent qu'à
  « pointer les outils vers le proxy » et que « l'ACL du NIC est ce qui impose »
  (`strict.ts:1-4`). Le raisonnement du commentaire de `project-config.ts` ne
  tient donc pas pour la sortie : une VM sous ACL stricte échoue fermée comme un
  conteneur.
- Ce qui manque pour qu'une VM passe par le proxy :
  1. **Une ACL de NIC pour la VM** : `desiredVmAcl` (`objects.ts:139-156`)
     est une ACL « tout sauf » (rejets de plages privées, trou 7070). Il en faut
     une qui ferme par défaut et n'ouvre que : tcp vers le proxy sur son port,
     tcp 7070 vers l'adresse du pont (l'API de l'hôte, sans laquelle `forge-team`
     ne marche plus), `udp` 67 (DHCP). Un rejet bat un allow dans Incus (mesuré,
     `objects.ts:130-131`) : comme l'adresse du proxy tombe dans
     `10.0.0.0/8` etc., l'ACL ne doit **pas** porter les rejets de plages
     privées (la sortie par défaut `reject` suffit) ou doit en découper l'adresse
     du proxy, comme `rangeWithout` le fait pour le pont.
  2. **Les réglages dans la VM** (`applyStrictSettings`, `strict.ts:109-130`) :
     variables, `/etc/profile.d`, apt, drop-in de Docker. Ils passent par
     `incus file push` et `incus exec`, qui marchent dans une VM (agent Incus) ;
     le drop-in de Docker est celui du démon **rootless** d'`aiuser`
     (`strict.ts:60-65`) : à confirmer pour l'image VM (non vérifié).
  3. **`NO_PROXY`** : aujourd'hui `localhost,127.0.0.1,::1` (`strict.ts:33`) ;
     pour une VM, toute requête vers l'adresse du pont (API de l'hôte)
     passerait par le proxy et serait refusée (port 7070 hors `Safe_ports`,
     `proxy.ts:65`). `forge-team` n'est pas touché (il ouvre une socket TCP
     lui-même), mais un autre outil de la VM qui parlerait à l'hôte le serait.
  4. **L'installation des paquets du projet** (`executors.packages`, installés en
     root à la création de la VM) passerait par le proxy : les dépôts Ubuntu et
     ce que les paquets tirent doivent être dans la liste (l'effet est déjà
     visible pour un conteneur strict : `apt update` y est limité à la source
     d'Anthropic, `provision-parts.ts:204-211` ; pour les paquets du projet,
     c'est une déduction, non essayée).
  5. **La construction de l'image VM** (`image-build.ts:92`) sort aussi
     directement.
- **Non vérifié** : le passage réel d'une VM par un proxy. Raison : cet hôte
  d'essai est un Incus 6.0.5 (sous la barrière 7.0.2/7.5.0, `strictModeSupported`
  rend `false` pour `6.0.5`, voir la question 5), `incus network create` y est
  resté suspendu plus de deux minutes, et un essai de VM démarre en minutes. La
  mesure qui manquait à la spec (« le chemin par le proxy ») reste à faire sur
  une instance jetable d'un hôte à jour.

### Options

| | Option | Coûte | Casse |
|---|---|---|---|
| A | La VM passe par le proxy comme un conteneur : ACL propre à la VM (proxy + API de l'hôte + DHCP, sortie par défaut `reject`), réglages posés par `applyStrictSettings`, le refus de `project-config.ts` retiré | Une ACL de plus à porter et à tester (frontière de sécurité), `NO_PROXY` par type d'instance, une mesure sur une vraie VM | Les VM existantes : leur NIC change, elles ne sortent plus que par le proxy (voir question 5) |
| B | Les VM gardent la sortie directe, « tout » n'est plus vrai pour elles ; l'ACL de la VM journalise (`state: logged`, `incus network acl show-log` existe : `incus network acl --help` rend `show-log`) | Presque rien | Le principe : les hôtes à exécuteurs VM ne sont pas couverts ; le journal ne donne que IP et port, pas le nom ; l'essai de `logged` sur une VM n'a pas été fait (non vérifié) |
| C | La VM est routée par le conteneur proxy (le proxy passerelle) | Un réseau routé à part, la fin du pont partagé | Tout le réseau de l'hôte ; hors de proportion |

### Recommandation

**A**, précédée d'une mesure sur une VM jetable d'un hôte à jour (le
refus n'a jamais été fondé sur une impossibilité). Une VM fermée à tout sauf le proxy casse SSH, UDP et les autres ports : si
le mainteneur retient D-A pour les conteneurs ouverts (voir « Décision à poser »),
la VM en mode ouvert doit suivre D-A aussi (80/443 seulement fermés, le reste
direct) et ne prendre l'ACL fermée que pour le mode strict ; l'option A vaut
donc d'abord pour la VM stricte. Les raisons de sécurité du
commentaire de `project-config.ts` sont à corriger dans le ticket de mise en
œuvre (la vraie raison était l'absence de mesure).

## 2. Ce qui n'est pas du HTTP

### Ce qui est vrai aujourd'hui

Ce que le proxy porte, vu sur la configuration réelle de `squidConfig()`
(`proxy.ts:64-69,76-92`) lancée en local :

| Essai | Résultat observé |
|---|---|
| HTTP simple, hôte de la liste : `curl -x … http://example.com/path?token=SECRET123` | `404` de l'origine ; ligne du journal : `TCP_MISS/404 906 GET http://example.com/path? …` |
| HTTPS, hôte de la liste : `curl -x … https://example.com/…` | `404` de l'origine ; ligne : `TCP_TUNNEL/200 6488 CONNECT example.com:443 …` |
| HTTPS, hôte refusé | `000` (tunnel refusé) ; `TCP_DENIED/403 … CONNECT www.wikipedia.org:443` |
| `git ls-remote https://gitlab.com/…` avec `HTTPS_PROXY` | `fatal: unable to access … CONNECT tunnel failed, response 403` |
| SSH sur le port 22 par `ProxyCommand "nc -X connect -x 127.0.0.1:3128 %h %p"` vers `github.com` | `nc: Proxy error: "HTTP/1.1 403 Forbidden"` ; journal `TCP_DENIED/403 … CONNECT github.com:22` (règle `deny CONNECT !SSL_ports`, `proxy.ts:78`) |
| SSH sur le port 443 vers `ssh.github.com` (`.github.com` dans la liste) par le même `ProxyCommand` | `Permission denied (publickey).` : le tunnel est établi jusqu'à la poignée de main SSH ; journal `TCP_TUNNEL/200 39 CONNECT ssh.github.com:443` |
| Un programme qui ignore le proxy, sur un hôte sans ACL (cette VM d'essai) : `curl --noproxy '*' https://example.com` | `200` : sans ACL de NIC, rien n'oblige à passer par le proxy |

Ce que cela dit :

- **HTTPS et HTTP** : portés, avec le nom lu sans déchiffrer (CONNECT
  `hôte:443` pour HTTPS). C'est la lecture du nom que le brief demande.
- **Git par SSH** : le port 22 est refusé par la configuration actuelle
  (`Safe_ports` 80 et 443, `SSL_ports` 443 : `proxy.ts:64-65,77-78`). Les hôtes
  qui offrent SSH sur 443 (GitHub : `ssh.github.com:443`) passent **déjà** par
  CONNECT, mais seulement avec un `ProxyCommand` que rien ne pose aujourd'hui.
  À noter aussi : un agent n'a pas besoin de SSH vers GitHub pour son travail,
  `origin` est un miroir de l'hôte (`containers/common/agent-instructions.md`,
  section Git) ; seul un dépôt tiers cloné par SSH est concerné.
- **Un autre port TCP** (Postgres, MySQL, Redis tiers, un service sur 8443) :
  refusé par `Safe_ports`. Autoriser CONNECT vers un port quelconque en mode
  ouvert en ferait un tunnel TCP par nom, mais un client qui ne parle pas
  « HTTP CONNECT » ne s'en sert pas sans ProxyCommand ou outil dédié : le
  programme doit le savoir.
- **UDP** (QUIC/HTTP3, DNS direct, NTP, WireGuard) et **ICMP** : un proxy HTTP
  ne les porte pas. Les clients HTTP/3 reviennent à TCP quand UDP:443 est refusé
  (comportement des clients, non vérifié ici).
- **Un outil qui ignore `HTTPS_PROXY`** : Java, un binaire statique avec sa propre
  pile, un `curl --noproxy`. En mode strict c'est déjà « échoue fermé » : l'ACL
  refuse (`docs/executors.md:38-45`, `agent-instructions.md:47`). En mode ouvert,
  `clearStrictSettings` supprime ces réglages (`strict.ts:136-141`) : rien
  n'est posé, tout sort directement.
- **Docker pendant un build** : le démon reçoit le proxy par le drop-in systemd
  (`strict.ts:60-65`, pour les pulls) ; les étapes `RUN` d'un `docker build` et
  les conteneurs lancés n'en reçoivent pas d'office (`docs/executors.md:58-59`).
  Docker sait injecter le proxy dans les builds et les conteneurs par la clé
  `proxies` de `~/.docker/config.json` (documentation de Docker, **non vérifié
  ici** : pas de Docker dans cet essai) ; forge ne la pose pas aujourd'hui.
- **DNS** : `forge-egress` rejette les plages privées dont l'adresse du pont ;
  le commentaire de `objects.ts:136-138` dit que « le DHCP et le DNS d'Incus sur
  le pont restent joignables » pour un conteneur. Le DNS direct existe donc
  dans les deux modes ; un journal des requêtes du dnsmasq du pont (nom, client,
  heure, pour tous les protocoles) serait une source de noms hors proxy. **Non
  vérifié** : la création du réseau d'essai est restée suspendue (voir plus haut).
- **Interception** : l'ACL d'Incus n'a que les actions `allow`, `reject`, `drop`
  (documentation d'Incus, non revérifiée ici) : rediriger 80/443 vers squid
  demande des règles `nftables` de l'hôte (le rôle `firewall` n'a aujourd'hui
  que `input` et `forward`, `host/ansible/roles/firewall/templates/nftables.conf.j2:63-103`)
  et, pour lire le nom d'une connexion TLS sans la déchiffrer, le paquet
  `squid-openssl` (`apt-cache policy squid-openssl` rend un candidat
  `7.7-0ubuntu0.26.04.2` ; le paquet installé par forge est `squid`, GnuTLS :
  `proxy.ts:165`, `squid -v` d'essai) avec `ssl_bump peek` puis `splice`. Un
  nom lu dans le SNI ne l'est plus avec ECH (Encrypted Client Hello), et un
  client peut mentir sur le SNI (domain fronting) : le filtre par nom devient
  plus faible que par CONNECT. **Non vérifié** : aucun essai d'interception
  (pas d'instance Incus utilisable).

### Options

| | Option | Coûte | Casse |
|---|---|---|---|
| O1 | **Proxy explicite partout, tout le reste fermé** : en mode ouvert aussi, l'ACL du NIC n'ouvre que le proxy (et DHCP) ; le proxy autorise tout hôte public sur 80/443, et CONNECT vers tout port en ouvert ; forge pose `ProxyCommand` pour SSH | Le plus de code : règles de port côté squid, `~/.ssh/config` posé, `docker config.json` | SSH:22, UDP, un outil qui ignore le proxy, des ports : « un mode ouvert qui casse en silence un outil qui marchait » (le brief le refuse) : ici ce n'est pas silencieux (refus immédiat) mais c'est une régression de ce qui marchait |
| O2 | **Explicite pour le HTTP(S), sortie directe gardée pour le reste** : l'ACL du NIC rejette le tcp 80/443 vers l'extérieur (hors proxy) et laisse sortir le reste (SSH, UDP, autres ports), comme aujourd'hui, avec `state: logged` pour que ce trafic laisse une trace (IP, port, heure) | Moyen : la règle d'ACL, les réglages par mode, le `config.json` de Docker | **`forge-proxy` partage `forge-egress` (`objects.ts:316`) : le rejet de 80/443 doit en être séparé (une ACL propre au proxy), sinon il se coupe lui-même ; un rejet bat un allow, et son adresse est dans les plages privées**. Un outil qui ignore `HTTPS_PROXY` sur 80/443 est refusé tout de suite (échec net, pas de blocage) au lieu de passer ; « tout » devient « tout le HTTP(S) » |
| O3 | **Interception transparente de 80/443** vers un squid `intercept` + `ssl_bump peek/splice` | Le plus lourd : règles nftables de l'hôte, `squid-openssl`, `ssl_bump`, ECH | Rien ne casse côté outil (le programme ne sait pas) ; le nom lu dans le SNI est moins fiable que CONNECT ; l'ACL du NIC et le DNAT doivent être sûrs ensemble (frontière de sécurité de plus) |
| O4 | **Le proxy passerelle** (tout le trafic routé par `forge-proxy`) | Refonte du réseau (pont, NAT, routes) | Tout ; non |

### Recommandation

**O2** en premier pas : elle tient « tout le HTTP(S) passe par le proxy, et se
lit » sans casser SSH, UDP ni les ports que les outils utilisent aujourd'hui, et
elle est la seule qui fait échouer un outil qui ignore le proxy par un refus net
plutôt que par une sortie qui échappe au journal. Les tunnels SSH sur 443 par
CONNECT restent possibles pour l'humain qui veut ce chemin. La question de
principe (ce qui n'est pas du HTTP garde-t-il une sortie directe ?) est au
mainteneur : voir « Décision à poser ».

## 3. Ce que le journal garde

### Ce qui est vrai aujourd'hui

- Le journal est l'`access_log` natif de squid : `access_log
  daemon:/var/log/squid/access.log squid` (`proxy.ts:21,61`). Format observé :
  `heure-epoch durée-ms client action/code octets méthode URL – hiérarchie/IP type`,
  par exemple :
  `1797653865.946 25 127.0.0.1 TCP_TUNNEL/200 6488 CONNECT example.com:443 - HIER_DIRECT/172.66.147.243 -`.
- **Pas de contenu** : un CONNECT n'est pas déchiffré, la ligne ne porte que le
  nom et le port (observé ci-dessus).
- **Pas de secret dans une adresse, pour la requête HTTP simple observée** : la
  requête `…/path?token=SECRET123` est journalisée `GET http://example.com/path?`
  (les paramètres sont coupés), et `…/p?apikey=KEY1` refusé est journalisé
  `GET http://evil.test/p?`. Mais c'est le **défaut de squid**
  (`strip_query_terms on`), non posé par forge : `squidConfig` ne le dit pas
  (`proxy.ts:49-94`). Le chemin, lui, reste (`/bot<jeton>/…` d'une API en HTTP
  clair serait dans le journal) ; en HTTPS aucun chemin n'est vu.
- **Taille, durée** : les lignes observées font 100 à 130 octets. La rotation est
  celle du paquet : `daily`, `compress`, `delaycompress`, `rotate 2`
  (`/etc/logrotate.d/squid` du paquet 7.7, lu après installation) : le fichier
  courant plus deux archives, soit 2 à 3 jours d'historique, après quoi tout
  disparaît. Le disque racine du proxy est de 4 GiB (`objects.ts:320`). Que le
  rôle de rotation (`logrotate` du conteneur `images:ubuntu/26.04`) tourne bien dans
  l'instance du proxy n'a pas été vérifié (pas d'instance).
- **Qui lit** : `forge-host egress log [<owner/repo>]` (`docs/commands.md:392`,
  `host/src/commands/runtime/egress-log.ts:53-91`) : `tail -n 200` du fichier
  (ligne 59), puis le nom du conteneur par bail DHCP, par `user.forge.ipv4` (une
  adresse notée au dernier démarrage, `strict.ts:205-216`), puis par `incus list`
  (lignes 63-76), puis le filtre par dépôt **après** la coupe à 200 lignes (ligne
  83) : en mode ouvert, un conteneur bavard fait disparaître les lignes d'un
  autre. Les champs passent par `printable` (`egress-log.ts:9-10,84`). Je n'ai
  trouvé aucun autre lecteur : ni la console ni l'orchestrateur (`grep` sur
  `workstation/` : `egress` n'est que dans `forge.ts` et `completion.ts`, des
  noms de commande).
- Le journal dit déjà `allowed`/`denied`/`error` (`egress-log.ts:21-25`).

### Options

| | Option | Coûte | Casse |
|---|---|---|---|
| J1 | Ne rien changer au format ; seulement l'étendre au mode ouvert | Rien | Le volume (tout le HTTP(S) des conteneurs ouverts) tient en 2-3 jours ; le chemin d'une requête HTTP en clair est gardé ; `egress log` perd les petits conteneurs |
| J2 | Format fixe par `logformat` : heure, durée, client, résultat, méthode, **hôte:port seulement**, port local du proxy (qui distingue le relais), octets ; `strip_query_terms on` posé explicitement | Un `logformat` à écrire et un test (un jeton dans un chemin n'apparaît pas) ; le code de format `%>rd` du domaine est à vérifier (**non vérifié**) | Rien pour le lecteur humain ; le parseur de `egress-log.ts` suit le format (c'est un contrat de ligne analysée par un programme) |
| J3 | J2 + lecture par conteneur **avant** la coupe, `--since`, une rotation de 14 jours ou une taille bornée | Un peu de code dans `egress-log.ts`, une conf `logrotate` poussée dans le proxy | Rien |

### Recommandation

**J2 + J3**. Le brief demande de garder « le domaine seulement » ; sans
`logformat`, le journal garde le chemin des requêtes HTTP en clair. Le volume
est modeste (de l'ordre de 100 octets par connexion HTTPS, une ligne par tunnel,
pas par requête) : estimation, non mesurée sur un vrai projet.

## 4. Le coût d'un point de passage unique

### Ce qui est vrai aujourd'hui

- **Débit** (essai local sur cette VM de 7 vCPU, un fichier de 1 GiB servi en
  HTTP sur la boucle locale, squid avec la configuration de forge sans la règle
  `privdst`, qui interdit la boucle locale) : direct `2 659 481 756 o/s` ;
  par squid, un flux `291 209 573 o/s` (3,7 s pour 1 GiB) ; quatre flux en
  parallèle `48 494 380`, `48 493 509`, `48 492 571` et `48 495 973 o/s`, soit
  environ `194 Mo/s` au total. Squid
  n'a qu'un worker (`squidConfig` ne met pas `workers`) : un seul cœur. À
  l'échelle d'un uplink d'hôte (1 Gbit/s, soit 125 Mo/s) le proxy n'est pas le
  goulot ; un CONNECT HTTPS ne fait que copier. **Non vérifié** : le chemin
  réel (pont Incus, NAT, conteneur proxy limité à 512 MiB,
  `objects.ts:302`), pas de `limits.cpu` sur le proxy.
- **Panne du proxy** (squid arrêté puis `curl`, `git` et `npm` avec
  `HTTPS_PROXY=http://127.0.0.1:3128`) :
  - `curl: (7) Failed to connect to example.com port 443 via 127.0.0.1 after 0 ms: Could not connect to server`
  - `git ls-remote …` : `fatal: unable to access '…': Failed to connect to github.com port 443 via 127.0.0.1 after 0 ms`
  - `npm view left-pad version` : **aucun message** pendant les 20 s de la limite
    (tué par `timeout 20`) : un blocage en silence.
  Aucun message ne nomme `forge-proxy` : l'agent voit « impossible de joindre
  `<adresse>` », ce qui ressemble à un réseau tombé.
- **Ce que l'agent perd** : le trafic de Claude Code lui-même (API Anthropic)
  passe par le proxy en strict (`strict.ts:40-48`, `NODE_USE_ENV_PROXY`) : une
  panne arrête la session de tout conteneur qui passe par lui. Aujourd'hui un
  conteneur ouvert n'en dépend pas ; avec « tout par le proxy » la panne du proxy
  devient une panne de toute l'équipe, et le mode ouvert aussi.
- **Ce que forge voit** : seulement au démarrage d'un conteneur strict
  (`egressBeforeStart`, `strict.ts:172-196`) : proxy absent → avertissement
  `starts without any egress` ; proxy arrêté → forge le démarre ou avertit. Pas de
  sonde continue. Le conteneur du proxy démarre au boot (`boot.autostart`,
  `objects.ts:304`), squid est activé (`proxy.ts:170`), `forge setup` relance
  squid s'il n'est pas actif (`proxy.ts:216,228-231`). Le proxy reçoit les mises à
  jour de sécurité tout seul (`unattended-upgrades`, `proxy.ts:27,31,165`) : un
  `squid` mis à jour redémarre. Pas d'alerte dans `forge team status` que j'aie
  trouvée dans `host/src` (non exhaustif).
- **Rechargement** : « squid refuse les connexions quelques secondes après un
  démarrage, un redémarrage ou un `reconfigure` » (`proxy.ts:108-110`) : changer
  la liste blanche coupe un instant **tout** le trafic, où aujourd'hui il ne
  coupe que le strict.
- **Ressources, non vérifié** : le nombre de descripteurs de fichiers de squid
  (un tunnel en prend deux) devant des dizaines de conteneurs qui font du
  `npm install` ou du Chrome ; la valeur par défaut du paquet n'a pas été lue.

### Options

| | Option | Coûte | Casse |
|---|---|---|---|
| C1 | Un seul proxy, **plus une sonde** : `forge team status` et la console disent « forge-proxy arrêté » ; un redémarrage par l'hôte ; un message dans `agent-instructions.md` qui nomme le proxy et dit quoi faire | Peu | La panne reste une panne de tous, mais dite |
| C2 | Un deuxième proxy (HA) | Une adresse réservée de plus (le bloc réservé du pont est petit : `ipv4.ts:86-87`, de 8 adresses), de la synchronisation de la liste, un basculement | Complexité sans besoin mesuré |
| C3 | Pas de proxy pour le mode ouvert : il sort comme aujourd'hui, le journal vient d'ailleurs | Rien | Le principe de la décision |

### Recommandation

**C1.** Un seul proxy ; la sonde et les messages sont ce qui fait supporter le
point unique. Mesurer le débit sur un hôte réel (`iperf` ou un `docker pull`
sous charge) avant de décider qu'un deuxième proxy n'est pas utile ; régler
`reconfigure` pour qu'il ne coupe rien quand la liste ne change pas.

## 5. La mise à jour d'un hôte installé

### Ce qui est vrai aujourd'hui

- `forge update` déploie `forge` sur l'hôte, lance `forge-host setup`, puis fait
  ce que fait `forge team up` (`docs/updating.md`, section Updating). Il ne
  met **pas** Incus à jour : « the system's own updates (packages, Incus within
  its channel, …) » sont à `forge install` (même page) ; `forge update` dit sur
  ses dernières lignes quand `forge install` est à lancer, y compris quand le
  rôle Incus a changé.
- Le canal d'Incus que la playbook installe : `https://pkgs.zabbly.com/incus/lts-7.0`
  (`host/ansible/roles/incus/defaults/main.yml:4`) ; il publie 7.0.2 depuis
  octobre 2026 (`docs/executors.md:60-63`).
- Aujourd'hui, un Incus trop ancien n'est **pas** une erreur : `forge-host setup`
  imprime un NOTICE (« Nothing to fix now: containers get the default open
  egress … forge-proxy is not created ») et saute les objets stricts
  (`host/src/commands/runtime/setup.ts:98-112`) ; seul un rôle strict est
  refusé (`requireStrictIncus`, `host-contract.ts:148-161`).
- La règle de version, essayée sur la fonction du dépôt
  (`strictModeSupported`, `host-contract.ts:112-121`, appelée par un petit script
  hors dépôt) : `6.0.5 false`, `7.0.1 false`, `7.0.2 true`, `7.0.3 true`,
  `7.1.0 false`, `7.4.0 false`, `7.5.0 true`, `8.0.0 true`. Elle correspond à
  la phrase du brief (7.0.2 ou plus sur la ligne 7.0 LTS, 7.5.0 ou plus). Cet hôte
  d'essai est en 6.0.5 : il serait refusé.
- Ce qui change pour un conteneur déjà là : un conteneur ouvert **hérite** son
  NIC du profil `agent-forge` (`objects.ts:114-127` ; `egress.ts:25-33` exige que
  l'ouvert n'ait pas de `eth0` local). Changer l'ACL du profil change donc le NIC
  de tous les conteneurs ouverts **en marche**, d'un coup, sans que leurs
  variables d'environnement et leurs réglages (apt, drop-in de Docker, posés par
  `egressAfterStart` à chaque démarrage, `strict.ts:198-203`) aient suivi. Un
  strict a un NIC local surchargé (`strictLaunchArgs`, `strict.ts:73-81`), pas ce
  problème. Redémarrer le démon Docker pour poser le drop-in arrête ce qu'il
  fait tourner (`restartDocker`, `strict.ts:98-105`).

### Options

| | Option | Coûte | Casse |
|---|---|---|---|
| M1 | **Bascule d'un coup** : `forge update` → `setup` change l'ACL du profil et crée le proxy ; les conteneurs en marche perdent le 80/443 direct avant d'avoir leurs variables | Peu de code | Les sessions en cours : un `npm install` ou un `git fetch` en vol échoue ; contraire à « sans geste » et à « rien ne casse en silence » |
| M2 | **Bascule par conteneur, au prochain démarrage** : l'ACL du profil ne change pas tout de suite ; au démarrage (`egressBeforeStart`/`egressAfterStart`) forge pose le NIC local (comme le strict), les variables et les réglages ; l'ACL du profil change une fois qu'aucun conteneur ne l'utilise plus (un marqueur `user.forge.egress` à trois états) | Un marqueur et une migration de plus dans `strict.ts` ; la machine à états de `egress.ts` à étendre | Rien tant que le conteneur n'est pas redémarré ; l'ancienne sortie directe reste ouverte pendant la migration (à dire dans le compte rendu) |
| M3 | Bascule d'un coup mais **après** que `forge update` a redémarré les conteneurs (c'est ce que fait `forge team up`) | Un redémarrage de l'équipe | Les missions en cours (un `forge update` en attend déjà la fin) |

Pour un hôte trop ancien :

| | Option | Coûte | Casse |
|---|---|---|---|
| R1 | `forge-host setup` **échoue** avec la marche à suivre (le NOTICE devient une erreur) | Le texte et un test | Un `forge update` qui a déjà déployé la nouvelle `forge` sur un hôte en 7.0.1 laisse l'hôte refusé : les conteneurs tournent, `setup` s'arrête |
| R2 | R1 + une vérification **avant** de déployer : `forge update` lit la version d'Incus de l'hôte (champ optionnel de `hello`, capacité nommée, `docs/reading.md`) et refuse sans rien déployer ; un hôte sans le champ est traité comme n'en ayant aucune capacité | Une capacité de plus (`host/CLAUDE.md`), `docs/reading.md`, `docs/updating.md` | Rien |

La marche à suivre à écrire dans le refus (le texte actuel va déjà dans ce sens,
`host-contract.ts:155-158`) : sur une VM d'hôte forge, `forge install --host <nom>`
(joue la playbook, qui prend Incus dans `lts-7.0`), puis `forge update` ; en mode
local Lima, `forge install` de la VM ; pour un hôte en 7.1 à 7.4 (feature
release sous la barrière 7.5.0) : passer au canal de fonctionnalités de Zabbly
(7.5.0 ou plus) ou reconstruire l'hôte sur `lts-7.0` (revenir de 7.x à 7.0
n'est pas pris en charge par Incus à ma connaissance : **non vérifié**). La
phrase du brief (« la mise à jour d'un hôte installé, sans geste ») n'est tenue
que pour un hôte déjà à la bonne version ; pour les autres, le geste est
`forge install`, dit par le refus.

### Recommandation

**M2 + R2.** La bascule par conteneur au démarrage tient « sans geste » sans couper
une session ; le refus avant déploiement évite de laisser un hôte à moitié mis à jour.
Si M2 est jugé trop long, M3 est le repli (un redémarrage de l'équipe pendant
`forge update`).

## Le conteneur relais de T-34 : comment il se rattache

Le relais est un fait à ne pas casser : sa règle est fixe (GitHub seulement,
`github.com` et `api.github.com`, noms exacts), indépendante du mode et de la liste
de l'humain.

- **Où il est** : `host/src/services/egress/proxy.ts:41-47` (`RELAY_HOSTS`) et
  `:53-55,81-85` (port `3129` nommé `relay` ; `allow relayport relay_hosts !privdst`
  puis `deny relayport`, avant toute règle de l'humain) ; `objects.ts:19-23,251-265`
  (ACL `forge-relay`) ; `host/src/services/relay/relay.ts:33-37` (ses variables
  pointent vers le port 3129). Ce code est sur `main` (commit `1c24cd78`,
  `feat: the relay container, its fixed GitHub-only proxy rule`) ; les autres
  sous-tâches de T-34 (`team/agent/T-34.2`, `T-34.3`) y ajoutent le service de
  préparation et le réglage par dépôt, sans toucher la règle.
- **Il suit déjà le modèle voulu** : chemin unique (ACL fermée sauf le proxy),
  filtre indépendant. C'est le gabarit du reste : « le chemin est l'ACL du NIC, le
  filtre est une règle `http_access` par **port nommé** ».
- **Rattachement proposé** : pour que le mode décide du filtre seulement, ajouter
  un **troisième port nommé** (par exemple `open`, à côté de `3128` strict et `3129`
  relais) : le strict garde `3128` et la liste ; l'ouvert prend le nouveau
  port, qui autorise tout hôte public (`allow openport !privdst`) ; le relais
  garde `3129`. Chaque ACL de NIC n'ouvre que son port, comme `desiredRelayAcl`.
  Squid ne sait pas deviner un mode d'après une adresse source (DHCP) : le
  port est le seul choix qui ne dépende pas d'une adresse.
- **Ce qu'il ne faut pas casser** : (1) les deux lignes du relais restent
  **avant** toute règle `agents` (`proxy.ts:83-86`) ; la règle d'ouverture ne
  s'applique qu'à son port ; (2) `desiredProxyAcl` (entrée du proxy,
  `objects.ts:226-235`) liste les ports : le nouveau s'y ajoute sans toucher le
  relais ; (3) le relais ne reçoit jamais le port ouvert, ni l'ouvert le port du
  relais (ACL de NIC) ; (4) le journal distingue le relais (`logformat` avec le
  port local) pour que ses lignes ne se mêlent pas à celles des conteneurs.

## Décision à poser au mainteneur (jamais tranchée ici)

**Le mode ouvert garde-t-il une sortie directe pour ce que le proxy ne sait pas
porter (SSH:22, UDP, un port quelconque, un outil qui ignore le proxy) ?**

| Option | Ce que c'est | Pour | Contre |
|---|---|---|---|
| D-A (recommandée) | Garder la sortie directe pour tout ce qui n'est pas 80/443 ; le proxy porte tout le HTTP(S) ; l'ACL journalise (`logged`) ce qui sort directement | Rien de ce qui marche ne casse ; le HTTP(S) se lit entièrement et un outil qui l'ignore échoue net ; le plus petit changement de sécurité | « Tout » devient « tout le HTTP(S) » : SSH, UDP, autres ports ne sont vus que par IP et port ; l'agent peut sortir des données par un autre port |
| D-B | Fermer toute sortie hors du proxy, aussi en ouvert ; CONNECT vers tout port en ouvert | « Tout » est vrai et lisible | SSH:22, UDP, les ports non HTTP cassent pour ceux qui les utilisent aujourd'hui ; les clients doivent savoir parler à un proxy |
| D-C | Interception transparente de 80/443 (et laisser le reste direct ou fermer) | Aucun outil n'a à savoir | Complexité, règles nftables de l'hôte, ECH et domain fronting ; la lecture du nom est moins fiable que CONNECT |

Ma recommandation : **D-A**, avec une revue de ce qui sort en direct après un
mois de journal de l'ACL, pour décider alors d'un D-B ciblé sur les ports qui
n'ont jamais servi. À trancher aussi : l'instance de construction de l'image
passe-t-elle par le proxy (elle fait beaucoup de téléchargements) ? Le
constat ne la tranche pas (la mise en œuvre doit au moins lui donner le port
ouvert).

## Estimation de la suite

Ce qui suivrait, en sous-tâches (à confirmer par le mainteneur) :

| # | Sous-tâche | Taille | Contenu |
|---|---|---|---|
| 1 | Le proxy et ses ACL (dont une ACL propre au proxy, séparée de `forge-egress`) | M | port ouvert, règle d'ouverture, `logformat`, `strip_query_terms`, ACL de NIC pour le mode ouvert (selon D) ; `PROXY_RECIPE` change donc tous les proxys sont recréés (`proxy.ts:15-17`) |
| 2 | Le conteneur : réglages et bascule | M | variables et réglages dans les deux modes, `clearStrictSettings` retiré, marqueur et migration par conteneur (M2), préconditions : `setup` échoue sur un Incus trop ancien, `hello` annonce la version (R2) |
| 3 | Les exécuteurs en VM | M | ACL et profil stricts de la VM, `NO_PROXY`, refus de `project-config.ts` levé ; une **mesure** sur une VM jetable d'un hôte à jour |
| 4 | Le journal et sa lecture | S | `logformat`, rotation, `egress log` par conteneur avant la coupe, `--since` |
| 5 | Documentation et tests | S | `docs/executors.md`, `commands.md`, `reading.md` (champ de `hello`), `updating.md`, `docs/security-principles.md` (principe 9), `agent-instructions.md:47` ; tests d'ACL, de machine à états du marqueur, du refus de version, et un test d'intégration (`FORGE_INTEGRATION=1`) sur Incus jetable |

Ensemble : un ticket de **taille L** (trois sous-tâches de taille M, deux de
taille S), à découper en pile ; la moitié du travail est dans des fichiers
critiques. Le test de l'hôte (`host/ansible/tests/vm-test.sh`) ne serait
nécessaire que si le rôle `firewall` change, c'est-à-dire l'option D-C.

### Fichiers critiques que la mise en œuvre toucherait

(`host/README.md:10-24`, revue humaine et relecteur de sécurité exigés, une
justification en commentaire de chaque règle réseau, `docs/security-principles.md`
principe 9)

- `host/src/services/egress/` en entier : `proxy.ts`, `strict.ts`, `allowlist.ts`.
- `host/src/services/incus/objects.ts` : les ACL, le profil, le NIC.
- `host/src/services/project/provision.ts` : les arguments de lancement de chaque
  conteneur et de l'aperçu ; `host/src/services/project/agent-files.ts` si les
  réglages passent par les fichiers poussés.
- `host/src/services/relay/` (lecture : le rattachement ; modification seulement si
  le port ouvert l'impose) et son rôle.
- `host/ansible/roles/firewall/` seulement pour D-C.
- `host/src/container-api/` n'est touché que si l'API des VM demande un autre port.

## Ce qui n'a pas pu être vérifié

| Quoi | Pourquoi |
|---|---|
| Une VM qui sort réellement par le proxy | Hôte d'essai en Incus 6.0.5 (sous la barrière 7.0.2/7.5.0), `incus network create` suspendu plus de deux minutes, un essai de VM démarre en minutes ; pas d'hôte jetable à jour sous la main |
| L'ACL `state: logged` et `incus network acl show-log` sur du trafic réel | Aucun conteneur ou VM d'essai n'a été créé ; seule l'existence de la commande est vue (`incus network acl --help`) |
| Le journal DNS de dnsmasq comme source de noms | Création du réseau d'essai suspendue |
| Interception (nftables DNAT, `ssl_bump peek/splice`, `squid-openssl`) | Pas d'instance de pont à régler ; seuls le paquet et la règle d'ACL d'Incus ont été lus |
| `logformat` avec le domaine seul (`%>rd`) | À essayer en même temps que la sous-tâche 4 |
| Débit par le vrai chemin (pont, NAT, limites du conteneur proxy) et descripteurs de fichiers de squid | Un seul squid sur la boucle locale d'une VM a été mesuré |
| Le `config.json` de Docker (`proxies`) et le drop-in de Docker d'une VM | Pas de Docker dans l'essai ; les deux sont à vérifier avec la sous-tâche 3 |
| La rotation du journal dans l'instance du proxy | Pas d'instance du proxy ; seul le fichier `logrotate` du paquet a été lu |
| Qu'un retour de 7.x à 7.0 soit impossible | Documentation d'Incus non relue ici |
