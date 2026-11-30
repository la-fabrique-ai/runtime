# First install, plan 0: the README in pages — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The README is a page of about 150 lines that makes one want to try the forge; everything else it held is in pages under `docs/`, one subject each, with no content changed.

**Architecture:** A move, not a rewrite. Each section of today's README goes to one page as it is; the README keeps a pitch, a ticket's life in a few lines, the quick start, and a table of the pages. Links between sections are rewritten to the new paths.

**Tech Stack:** Markdown. No code, no test.

**Spec:** `docs/superpowers/specs/2026-11-30-first-install-and-guards-design.md` (§6.4, decision 69). First of four pull requests, branch `agent/readme-pages`, from `origin/main`.

## Global Constraints

- **No content changes**: a sentence moves or stays; it is not rewritten, shortened or corrected here. What is wrong today stays wrong and is fixed by the plan that owns the subject (plans 1 to 3).
- The only new text is the README's own: the pitch, the ticket's life, the table of pages. Written in English, no personal value, no claim the code does not back.
- Every link that pointed inside the README points to its new place; no dead anchor.
- `SECURITY.md`, `docs/connector.md`, `docs/reading.md` and `ansible/README.md` do not move.
- No test on documentation (repository rule).

## Review Focus

1. **A link from code or from a message to a README anchor** (`README.md#…` in `cli/`, `container/`, `ansible/`, `teams/`): it follows the section to its page.
2. **A section referred to from two places**: it lives once, the other place links to it.
3. **`CLAUDE.md` and `container/CLAUDE.md`** naming the README as the install guide: they name the page.

---

### Task 1: The pages

**Files:**
- Create: `docs/install.md` (Quick start: local, steps 1 and 2 with the tables of what `forge install` changes; The local VM day to day; Remote host), `docs/project.md` (Set up a project, Another ticket manager, Executors have a `.env`, Configuration), `docs/briefs.md` (the briefs sections of step 3), `docs/tickets.md` (a ticket's life: the Pilot, the spec and the split, the QA, the review; Get the work back; Rules for getting work back; The spec in the repository), `docs/commands.md` (Commands; Herdr App; the forge mod), `docs/executors.md` (Executors and the host; Strict egress mode; Docker, Compose and the browser; The image), `docs/updating.md` (Updating; Release notes: the ticket-driven model), `docs/troubleshooting.md` (Troubleshooting)
- Modify: `README.md`

- [ ] **Step 1: List the README's sections** with their line ranges (`grep -n '^#' README.md`) and assign each to one page of the list above; a section that fits none goes to the nearest page, and the pull request's description names it.
- [ ] **Step 2: Move each section** to its page, in the README's order, headings kept (one level up where the page's title replaces a parent).
- [ ] **Step 3: Rewrite the links**: every `](#anchor)` and `README.md#anchor` in the repository (`grep -rn 'README.md#\|](#' --include='*.md' --include='*.ts' --include='*.sh' --include='*.yml' .`) points to the page that now holds the anchor.
- [ ] **Step 4: Verify** that no anchor is dead: for each link of step 3, the target file holds the heading. Expected: none missing.
- [ ] **Step 5: Commit** `docs: le README en pages, une par sujet, sans changer le contenu`.

### Task 2: The short README

**Files:**
- Modify: `README.md`, `CLAUDE.md`, `container/CLAUDE.md`

- [ ] **Step 1: Write the README**, about 150 lines, in this order: one paragraph on what the forge is (agents developing in isolated containers on a host you own, driven by tickets, you review and ship); **A ticket's life** as a numbered list of eight short lines (brief, tickets, spec and split with the Pilot, development, QA, review, shipping, merge); **Quick start**, the commands as they are today (the clone and `./cli/forge install`), linking to `docs/install.md`; **What you need** in five lines, linking to the same page; **Read more**, a table of the pages with one line each; Security in three lines linking to `SECURITY.md`; Developing agent-forge and License as they are.
- [ ] **Step 2: `CLAUDE.md`** (the sentence naming the README as the install guide by mode) and **`container/CLAUDE.md`** where they point to a README section: the page.
- [ ] **Step 3: Run** `npm run check` and `npm run test:unit` (a test that reads a README path would fail here). Expected: PASS.
- [ ] **Step 4: Commit** `docs: un README court, qui renvoie aux pages`.
