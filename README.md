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

<p align="center">
  <img src="docs/assets/steps.fr.svg" alt="Runtime, étape par étape : l'installation, puis la vie d'un ticket, du brief à la pull request" width="100%">
</p>

## Pourquoi Runtime

- 🔒 **Isolé par construction.** Les agents n'ont ni clé SSH ni accès GitHub,
  et ne poussent jamais. Seule une commande, lancée depuis votre machine,
  publie.
- 🎫 **Piloté par tickets.** Un agent Pilote transforme votre brief en tickets,
  specs et sous-tâches avec vous, et un orchestrateur confie chacune à un
  exécuteur libre.
- 🧪 **Testé avant que vous regardiez.** Chaque ticket terminé passe en QA de
  lui-même. Les défauts deviennent des correctifs, et après deux QA en échec
  de suite le ticket revient vers vous.
- 📚 **Empilé et relisible.** Une pull request par sous-tâche, empilées sur
  GitHub, re-signées avec votre clé.
- 💻 **Indépendant de votre portable.** Chaque container est une machine dans
  Herdr App, et son terminal survit à la fermeture de votre portable.

## Démarrage rapide

**Prérequis**

- un Mac (validé sur Apple Silicon), avec [Homebrew](https://brew.sh) ;
- **[Herdr App](https://herdr.dev)** et **Herdr Core** (`hc`) ;
- [Claude Code](https://claude.com/claude-code) et un compte Claude, pour le
  token des agents ;
- une clé SSH que GitHub accepte, chargée dans votre agent SSH (`ssh-add -L`
  la montre) ;
- Node.js 24 ou plus récent, et git :

```bash
brew install node git
```

**Installation**

```bash
git clone https://github.com/la-fabrique-ai/runtime.git
cd runtime
./cli/forge init
```

`forge init` vérifie vos outils, propose d'installer par Homebrew ceux qui
manquent (Lima, Ansible, la CLI GitHub, à connecter par `gh auth login`), puis
vous guide jusqu'à votre premier brief. Comptez environ une heure.
[Le détail](docs/install.md) (en anglais).

## Comment tout s'articule

<p align="center">
  <img src="docs/assets/architecture.svg" alt="L'architecture de Runtime : votre machine, la VM hôte et les containers isolés, avec les sept flux numérotés ci-dessous" width="100%">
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
7. **Livrer.** Votre machine signe le travail et ouvre les pull requests. Rien
   d'autre n'écrit sur GitHub.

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
| [The console](docs/console.md) | Installer l'écran Herdr App et suivre un ticket de la demande à la livraison |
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
