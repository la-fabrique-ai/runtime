# La Fabrique Runtime

🇫🇷 **Français** · [🇬🇧 English](README.en.md)

**Confiez un brief à une équipe d'agents Claude Code. Recevez des pull
requests empilées, signées par vous.**

[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue)](LICENSE)
![Node.js 24+](https://img.shields.io/badge/node-24%2B-339933)
![Incus 7.0 LTS](https://img.shields.io/badge/incus-7.0%20LTS-orange)
![Ubuntu 26.04](https://img.shields.io/badge/host-Ubuntu%2026.04-E95420)

Runtime fait travailler des agents Claude Code sur des tickets, chacun dans son
propre container Incus isolé, sur une VM durcie que vous pilotez depuis votre
machine avec [Herdr App](https://herdr.dev). Vous écrivez le brief et relisez
le résultat. Les agents écrivent les specs, le code et la QA.

## Pourquoi Runtime

- 🔒 **Isolé par construction.** Les agents n'ont ni clé SSH ni accès GitHub,
  et ne poussent jamais. Une seule commande, sur votre machine, publie quoi que
  ce soit.
- 🎫 **Piloté par tickets.** Un agent Pilote transforme votre brief en tickets,
  specs et sous-tâches avec vous, et un orchestrateur confie chacune à un
  exécuteur libre.
- 🧪 **Testé avant que vous regardiez.** Chaque ticket terminé passe seul en
  QA. Les défauts deviennent des correctifs, et un ticket qui échoue encore
  revient vers vous.
- 📚 **Empilé et relisible.** Une pull request par sous-tâche, empilées sur
  GitHub, re-signées avec votre clé.
- 💻 **Indépendant de votre portable.** Chaque container est une machine dans
  Herdr App, et son terminal survit à la fermeture de votre portable.

## Comment tout s'articule

<p align="center">
  <img src="https://github.com/user-attachments/assets/9c68a6b2-429d-4072-b138-df98f546ed6b" alt="L'architecture de Runtime : votre machine, la VM hôte et les containers isolés, avec les sept flux numérotés ci-dessous" width="100%">
</p>

1. **Provisionner.** Votre machine installe et durcit l'hôte par SSH, avec
   Ansible. L'hôte est une VM Lima sur votre machine, ou une machine cloud ou
   de votre réseau local.
2. **Cloner.** L'hôte clone vos dépôts avec votre agent SSH transmis. Votre clé
   ne quitte jamais votre machine.
3. **Démarrer.** L'hôte démarre le container de contrôle et les exécuteurs.
4. **Confier.** L'orchestrateur confie chaque sous-tâche prête à un exécuteur
   libre.
5. **Travailler.** Les exécuteurs lisent le code dans des miroirs en lecture
   seule et commitent en local. Ils ne peuvent pas pousser.
6. **Récupérer.** Vous ramenez leurs branches dans votre propre clone pour les
   relire.
7. **Livrer.** Votre machine signe le travail et ouvre les pull requests. C'est
   le seul chemin vers GitHub.

## Démarrage rapide

Sur un Mac (Apple Silicon), ou sur Ubuntu 24.04 (pas encore validé sur une
vraie machine) :

```bash
git clone https://github.com/la-fabrique-ai/runtime.git
cd runtime
./cli/forge init
```

`forge init` vous mène de rien à un Pilote qui sait quoi construire. Il passe
par ces étapes, dans l'ordre :

1. **Outils.** Il vérifie ce qu'il vous faut et propose d'installer ce qui
   manque avec Homebrew. Rien ne tourne avant votre oui.
2. **Machine.** Une VM sur cette machine, ou un hôte distant donné par son
   adresse.
3. **Taille.** Les exécuteurs et la VM, calculés depuis la mémoire de votre
   machine.
4. **Installation.** Environ une heure, surtout le playbook et la construction
   de l'image.
5. **Projet.** Vos dépôts, leurs clones et votre dossier de briefs.
6. **Équipe.** Les containers démarrent, et vous écrivez ce que vous voulez
   construire.

S'il s'arrête, relancez-le : il reprend à la première étape qui n'est pas
faite. Chaque étape est décrite dans [Installing Runtime](docs/install.md)
(en anglais).

**Il vous faut** Node.js 24+, git, une clé SSH acceptée par GitHub dans votre
agent SSH, [Herdr App](https://herdr.dev) avec son `hc`, et un compte Claude.
`forge init` installe le reste, ou vous dit comment.

## Du brief à la pull request

```
brief ──▶ tickets ──▶ spec + découpage ──▶ dev ──▶ QA ──▶ relecture ──▶ livraison ──▶ merge
```

| Étape | Ce qui se passe | Commande |
|---|---|---|
| **Brief** | Vous déposez des documents de tout format | `forge briefs push` |
| **Tickets** | Le Pilote tire des tickets du brief, avec vous | |
| **Spec et découpage** | Le Pilote écrit la spec avec vous, puis empile les sous-tâches | `forge pilot <ticket>` |
| **Dev** | Les exécuteurs prennent les sous-tâches prêtes, une branche chacune, sans jamais pousser | |
| **QA** | Un exécuteur teste la pile, et chaque défaut devient un correctif | |
| **Relecture** | Vous ramenez le travail dans votre clone et le relisez avec le Pilote | `forge fetch <ticket>` |
| **Livraison** | Votre machine signe la pile, la pousse et ouvre les pull requests | `forge ship <ticket>` |
| **Merge** | Vous mergez sur GitHub, et le ticket passe terminé | `forge comments <ticket>` |

Vous suivez tout depuis votre machine. `forge tickets` montre ce qui avance et
ce qui vous attend, `forge answer` répond à la question d'un agent, et
`forge retry` relance un ticket bloqué.

## Documentation

La documentation détaillée est en anglais.

| Page | Ce qu'elle couvre |
|---|---|
| [Installing Runtime](docs/install.md) | `forge init`, hôte local ou distant, ce qui change sur votre machine |
| [The project and its configuration](docs/project.md) | `forge project`, un autre gestionnaire de tickets, chaque clé de configuration |
| [Working with briefs](docs/briefs.md) | Déposer des documents, ce qu'écrit le Pilote, un brief qui change |
| [A ticket's life](docs/tickets.md) | Le Pilote, les questions, la QA, la relecture, la livraison, plusieurs tickets à la fois |
| [Commands and daily use](docs/commands.md) | Toutes les commandes, Herdr App, reprendre la main |
| [Executors, egress and security](docs/executors.md) | Sortie réseau stricte, Docker et le navigateur, l'image, le modèle de sécurité |
| [Updating and release notes](docs/updating.md) | `forge update`, ce qui a changé |
| [When something goes wrong](docs/troubleshooting.md) | Dépannage |
| [Reading tickets from your machine](docs/reading.md) | La sortie `--json` de `forge tickets`, `ticket`, `init` et des autres |
| [Ticket connectors](docs/connector.md) | Brancher un autre gestionnaire de tickets |
| [ansible/README.md](ansible/README.md) | Provisionner un hôte à la main |

## Sécurité

[Le modèle de sécurité](docs/executors.md#security-model) dit contre quoi la
conception protège, et contre quoi elle ne protège pas. Pour signaler une
vulnérabilité, voir [SECURITY.md](SECURITY.md).

## Contribuer

Lisez [CONTRIBUTING.md](CONTRIBUTING.md), puis installez une fois le hook de
détection de secrets avec `npm run hooks:install`.

```bash
npm test && npm run check                       # tests unitaires, de contrat et bash, puis les types
npm run test:ansible && ansible-lint ansible/   # le playbook
FORGE_INTEGRATION=1 npm run test:integration    # contre un vrai Incus jetable
```

`ansible/tests/vm-test.sh` provisionne une machine neuve et la vérifie (voir
[ansible/README.md](ansible/README.md)). Un agent peut aussi développer Runtime
sur sa propre VM, comme [contributeur](docs/contributor-model.md). Les
conceptions et les plans sont dans `docs/superpowers/`.

## Licence

Copyright (C) 2026 les contributeurs de Runtime. Runtime est un logiciel
libre, sous [GNU Affero General Public License, version 3
uniquement](LICENSE) (`AGPL-3.0-only`).
