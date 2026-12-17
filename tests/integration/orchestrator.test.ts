// De bout en bout (forge à tickets, plan 1d) : des tickets Markdown aux
// branches empilées, avec le vrai service de l'orchestrateur, sur un Incus
// jetable, opt-in.
//
//   FORGE_INTEGRATION=1 node --test --test-concurrency=1 tests/integration/orchestrator.test.ts
//
// Le même montage que project.test.ts (project-lib.ts) : un projet Incus
// jetable, forge-selftest-orchestrator, un miroir d'origine tiré d'un dépôt
// local, l'API servie dans ce process. Ici, l'orchestrateur n'est pas arrêté :
// le service forge-orchestrator du contrôle lit la base des tickets et
// distribue. Aucun Claude : le forge-agent de chaque exécuteur ne fait que
// dormir (la session reste vivante, la reprise reste muette), et la suite joue
// l'agent : un commit sur la branche de la mission, puis `forge-team done`.
import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { CONTROL, executorName } from "../../host/src/services/project/project.ts";
import { openMarkdownBase } from "../../containers/control/src/tickets/markdown-base.ts";
import { hashBrief, writeLinks } from "../../shared/src/ticket/brief-links.ts";
import { branchRecord } from "../../host/src/services/git/branch-records.ts";
import type { ForgeConfig } from "../../host/src/services/config/config.ts";
import { ENABLED, incus, must, raw, run } from "./lib.ts";
import { REPO, git, pause, projectHarness, type ProjectHarness } from "./project-lib.ts";

const PROJECT = "forge-selftest-orchestrator";
// Les suites incus (1, 2), egress (3) et project (4) ont les leurs.
const SLOT = "5";
const EXECUTORS = [executorName(1), executorName(2)];
const TICKETS = ["T-1", "T-2"];
const SUBTASKS = TICKETS.flatMap((t) => [`${t}.1`, `${t}.2`]);
// L'attente bornée de la brique (3 min), un coup d'œil toutes les 2 s.
const DEADLINE_MS = 180_000;
const POLL_MS = 2_000;

const h: ProjectHarness | null = ENABLED ? projectHarness(PROJECT, SLOT, EXECUTORS.length) : null;
// Le flux de bout en bout est passé : le test de l'état reprend son contrôle.
let flowed = false;
// La config que sert l'API de la suite (le test des garde-fous y ajoute un dépôt).
let cfg: ForgeConfig;

before((t) => {
  if (!ENABLED) return (t as TestContext).skip("set FORGE_INTEGRATION=1 to run against a test Incus");
  h!.before();
});

after(async () => {
  if (h) await h.after();
});

// Les fichiers tels que l'humain les écrit : un ticket `dev` d'un dépôt sur
// `main`, deux sous-tâches `ready` du même dépôt (positions 1 et 2 : la
// seconde s'empile sur la première).
function writeTicket(base: string, id: string) {
  const dir = join(base, id);
  mkdirSync(join(dir, "subtasks"), { recursive: true });
  writeFileSync(join(dir, "ticket.md"),
    `id: ${id}\ntitle: Ticket ${id}\nstatus: dev\npriority: 0\nrepositories: ${REPO}:main\n\nLe ticket ${id}, de bout en bout.\n`);
  for (const k of [1, 2]) {
    writeFileSync(join(dir, "subtasks", `${k}.md`),
      `id: ${id}.${k}\nrepository: ${REPO}\nposition: ${k}\nrank: ${k}\nstatus: ready\nkind: implementation\n` +
      `fixes:\nreason:\nbranch:\npr:\n\nÉcris ${id}.${k}.txt.\n`);
  }
}

// Tous les fichiers de la base, pour le message d'un échec.
function dumpBase(dir: string): string {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(`--- ${relative(dir, p)}\n${readFileSync(p, "utf8")}`);
    }
  };
  try {
    walk(dir);
  } catch (e) {
    out.push(`(cannot read ${dir}: ${String(e)})`);
  }
  return out.join("\n");
}

// La mission que tient un exécuteur, d'après `forge-team status` (par l'API) :
// son genre et son id (la sous-tâche, ou le ticket d'une QA), ou null.
async function heldBy(name: string): Promise<{ kind: string; id: string } | null> {
  const r = must(`forge-team status in ${name}`, await h!.asAiuser(name, ["forge-team", "status"]));
  const m = /^mission: (?:(rebase|qa) )?(\S+)/m.exec(r.stdout);
  assert.ok(m, raw(`forge-team status in ${name}`, r));
  return m[2] === "none" ? null : { kind: m[1] ?? "dev", id: m[2] };
}

test("tickets in a Markdown base become stacked branches through the real orchestrator", { skip: !ENABLED }, async (t: TestContext) => {
  if (!h!.prepareImage()) return t.skip("no agent-base in project agent-forge (run 'forge image build')");
  cfg = h!.seed();

  const converged = h!.forge(["team", "converge"]);
  if (converged.status !== 0 && /the image has no forge-orch user/.test(converged.stderr)) {
    return t.skip("agent-base has no forge-orch user: run 'forge image build' with this branch");
  }
  must("team converge", converged);

  // Une session sans modèle : forge-agent dort, la session reste vivante.
  for (const name of EXECUTORS) h!.stubAgent(name, "#!/bin/sh\nexec sleep infinity\n");

  // Les tickets, en fichiers dans le dossier de l'hôte, comme l'humain les écrit.
  for (const id of TICKETS) writeTicket(h!.ticketBase, id);
  // T-1 vient d'un brief (plan b des briefs) : sa mission l'emporte, en lecture seule.
  const store = join(h!.root, "home", ".local", "share", "agent-forge", "briefs");
  mkdirSync(join(store, "shop"), { recursive: true });
  writeFileSync(join(store, "shop", "story.md"), "the story of T-1\n");
  writeLinks(store, "T-1", [{ path: "shop/story.md", hash: hashBrief(store, "shop/story.md") }]);
  let briefChecked = false;

  // Le service tourne (ses tours échouent tant que l'API ne répond pas), puis l'API.
  await h!.waitOrchestratorActive();
  await h!.serve(cfg);

  // La suite joue l'agent de chaque exécuteur qui tient une mission : un
  // commit sur la branche de la mission, puis `done`. Une sous-tâche n'est
  // jouée qu'une fois : l'exécuteur la tient encore jusqu'au tour suivant.
  const base = openMarkdownBase(h!.ticketBase);
  const played = new Set<string>();
  const deadline = Date.now() + DEADLINE_MS;
  let finished = false;
  while (!finished && Date.now() < deadline) {
    for (const name of EXECUTORS) {
      // Une QA (un ticket arrivé en `qa`) reste tenue : l'agent factice ne la rend pas.
      const held = await heldBy(name);
      if (held === null || held.kind !== "dev" || played.has(held.id)) continue;
      const s = held.id;
      const clone = `/workspace/${REPO}`;
      if (s.startsWith("T-1.") && !briefChecked) {
        const brief = "/etc/forge/mission/briefs/shop/story.md";
        // The host records the mission before it copies the mission's files: the
        // brief may land a moment after the mission is seen held.
        let read = await h!.asAiuser(name, ["cat", brief]);
        for (let i = 0; i < 30 && read.status !== 0; i++) {
          await pause(500);
          read = await h!.asAiuser(name, ["cat", brief]);
        }
        assert.equal(must(`${name} reads its ticket's brief`, read).stdout, "the story of T-1\n");
        const write = await h!.asAiuser(name, ["sh", "-c", `echo x >> '${brief}'`]);
        assert.notEqual(write.status, 0, raw(`${name} wrote its brief`, write));
        briefChecked = true;
      }
      assert.equal(must(`branch of ${name}`, await h!.asAiuser(name, ["git", "-C", clone, "rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim(),
        `agent/${s}`);
      must(`commit ${s} in ${name}`, await h!.asAiuser(name, ["sh", "-c",
        `cd ${clone} && echo '${s}' > '${s}.txt' && git add '${s}.txt' && git commit -q -m '${s}'`]));
      must(`forge-team done for ${s} in ${name}`, await h!.asAiuser(name, ["forge-team", "done"]));
      played.add(s);
    }
    const { tickets } = await base.listTickets({ status: ["qa"] });
    finished = TICKETS.every((id) => tickets.some((x) => x.id === id));
    if (!finished) await pause(POLL_MS);
  }
  if (!finished) {
    const journal = h!.inControl(["journalctl", "-u", "forge-orchestrator", "--no-pager", "-n", "50"]);
    assert.fail([
      `the tickets did not reach qa in ${DEADLINE_MS / 1000} s (played: ${[...played].join(", ") || "none"})`,
      raw("forge team status --json", h!.forge(["team", "status", "--json"])),
      raw("the orchestrator's journal", journal),
      `the ticket base:\n${dumpBase(h!.ticketBase)}`,
    ].join("\n"));
  }

  // Les tickets `qa`, chaque sous-tâche `done` avec le lien de sa branche.
  for (const id of TICKETS) {
    assert.equal((await base.getTicket({ id })).status, "qa", dumpBase(h!.ticketBase));
    const subtasks = await base.listSubtasks({ ticket: id });
    assert.deepEqual(subtasks.map((s) => [s.id, s.status, s.branch]),
      [1, 2].map((k) => [`${id}.${k}`, "done", `agent/${id}.${k}`]), dumpBase(h!.ticketBase));
  }
  assert.deepEqual([...played].sort(), SUBTASKS);
  assert.ok(briefChecked, "a T-1 mission was seen with its brief");
  // Le Pilote écrit un brief : par le canal, l'orchestrateur le demande à l'hôte, qui seul l'écrit.
  must("forge-team write-brief", await h!.asAiuser(CONTROL, ["sh", "-c", "printf '# Tech\\n' | forge-team write-brief notes tech.md"]));
  assert.equal(readFileSync(join(store, "notes", "tech.md"), "utf8"), "# Tech\n");
  const marks = JSON.parse(readFileSync(join(store, ".forge", "pilot", "notes.json"), "utf8"));
  assert.deepEqual(Object.keys(marks.files), ["tech.md"]);
  // Chaque branche au miroir des agents ; la sous-tâche 2 descend de la 1.
  const mirror = h!.teamMirror;
  for (const s of SUBTASKS) git(["--git-dir", mirror, "rev-parse", "--verify", `refs/heads/agent/${s}`], h!.root);
  for (const id of TICKETS) {
    const ancestor = run("git", ["--git-dir", mirror, "merge-base", "--is-ancestor", `agent/${id}.1`, `agent/${id}.2`]);
    assert.equal(ancestor.status, 0, raw(`agent/${id}.2 does not descend from agent/${id}.1`, ancestor));
  }
  // Plus aucune mission de développement : un exécuteur ne tient plus, au plus, que la QA d'un ticket.
  for (const name of EXECUTORS) {
    const held = await heldBy(name);
    assert.ok(held === null || (held.kind === "qa" && TICKETS.includes(held.id)), `${name} still holds ${JSON.stringify(held)}`);
  }
  flowed = true;
});

// Issue 201 : l'état de l'orchestrateur vit dans un dossier de l'hôte, monté
// dans le contrôle. La suite reprend le contrôle du test précédent, dont le
// curseur a consommé les évènements des quatre sous-tâches.
const STATE = "/var/lib/forge-orch/state";
const journal = () => must("the orchestrator's journal", h!.inControl(["journalctl", "-u", "forge-orchestrator", "--no-pager", "-o", "cat"])).stdout;
// La dernière ligne de reprise du journal, attendue au plus 60 s.
async function resumedAfter(): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const line = journal().split("\n").filter((l) => l.startsWith("[orchestrator] state: ")).at(-1);
    if (line) return line;
    await pause(POLL_MS);
  }
  assert.fail(raw("no state line in the orchestrator's journal", h!.inControl(["journalctl", "-u", "forge-orchestrator", "--no-pager", "-n", "30"])));
}
const cursorNow = async () => must("the cursor, as forge-orch", await h!.asOrch(["cat", `${STATE}/cursor`])).stdout.trim();

test("the orchestrator's state survives the control: deleted and created again, no event is read twice; a control of before moves its state to the host once", { skip: !ENABLED }, async (t: TestContext) => {
  if (!flowed) return t.skip("the flow above did not run");
  const dir = join(h!.root, "data", "agent-forge", "orchestrator", PROJECT);
  // The host folder: the forge user's, nothing for anyone else.
  const st = statSync(dir);
  assert.equal(st.uid, process.getuid!());
  assert.equal(st.mode & 0o007, 0, `mode ${(st.mode & 0o777).toString(8)}`);
  const cursor = await cursorNow();
  // The forge user reads it on the host, to look at it and back it up.
  assert.equal(readFileSync(join(dir, "cursor"), "utf8").trim(), cursor);
  const after = Number(cursor.split(" ")[0]);
  assert.ok(after >= SUBTASKS.length, `cursor ${cursor}`);
  // aiuser neither reads nor writes it.
  for (const argv of [["cat", `${STATE}/cursor`], ["touch", `${STATE}/aiuser`]]) {
    const r = await h!.asAiuser(CONTROL, argv);
    assert.notEqual(r.status, 0, raw(`aiuser ${argv.join(" ")}`, r));
  }

  // The processed tickets leave the base: an event read again would be logged as dropped.
  must("remove the tickets", h!.inControl(["rm", "-r", "-f", ...TICKETS.map((id) => `/var/lib/forge-orch/tickets/${id}`)]));
  must("delete the control", incus(PROJECT, ["delete", CONTROL, "--force"]));
  must("team converge", h!.forge(["team", "converge"]));
  await h!.waitOrchestratorActive();
  assert.ok((await resumedAfter()).startsWith(`[orchestrator] state: after event ${after}`), journal());
  // Three turns of the service (one every 10 s).
  await pause(35_000);
  const replayed = journal().split("\n").filter((l) => / event [0-9]+ /.test(l));
  assert.deepEqual(replayed, [], journal());
  assert.equal(await cursorNow(), cursor);

  // A control of before: its state in a local folder, the host folder empty.
  must("stop the orchestrator", h!.inControl(["systemctl", "stop", "forge-orchestrator"]));
  must("unmount the state", incus(PROJECT, ["config", "device", "remove", CONTROL, "orch-state"]));
  must("a local state", h!.inControl(["sh", "-c",
    `mkdir -p ${STATE} && printf '%s\\n' '${cursor}' > ${STATE}/cursor && chown -R forge-orch:forge-orch ${STATE} && chmod 700 ${STATE}`]));
  for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true });
  must("team converge", h!.forge(["team", "converge"]));
  await h!.waitOrchestratorActive();
  // Still the forge user's folder: the move copies the entries, never the old folder's owner or mode.
  assert.equal(statSync(dir).uid, process.getuid!());
  assert.deepEqual(readdirSync(dir), ["cursor"]);
  assert.equal(await cursorNow(), cursor);
  assert.notEqual(h!.inControl(["test", "-e", `${STATE}.moving`]).status, 0, "the copy set aside is gone");
  assert.ok((await resumedAfter()).startsWith(`[orchestrator] state: after event ${after}`), journal());
});

// Conflits et rafraîchissement (décision 48) : deux tickets d'un dépôt, tous
// deux passés par la QA. Le premier arrive sur la base du miroir d'origine ;
// un changement d'un autre fichier ne renvoie pas le second au développement,
// un changement des mêmes lignes le renvoie au rebase, et sa fiche dit qu'il
// est posé sur la nouvelle pointe.
function writeOne(base: string, id: string) {
  const dir = join(base, id);
  mkdirSync(join(dir, "subtasks"), { recursive: true });
  writeFileSync(join(dir, "ticket.md"),
    `id: ${id}\ntitle: Ticket ${id}\nstatus: dev\npriority: 0\nrepositories: ${REPO}:main\n\nLe ticket ${id}.\n`);
  writeFileSync(join(dir, "subtasks", "1.md"),
    `id: ${id}.1\nrepository: ${REPO}\nposition: 1\nrank: 1\nstatus: ready\nkind: implementation\n` +
    `fixes:\nreason:\nbranch:\npr:\n\nÉcris ${id}.1.txt.\n`);
}

// Un commit sur `main` du miroir d'origine, fait dans un clone jetable puis
// rapporté par le miroir lui-même (un fetch, sans rien pousser).
function commitOnOrigin(file: string, text: string) {
  const work = join(h!.root, `origin-work-${Date.now()}`);
  git(["clone", "-q", h!.origin, work], h!.root);
  writeFileSync(join(work, file), text);
  git(["add", file], work);
  git(["-c", "user.name=Peer", "-c", "user.email=peer@example.com", "commit", "-q", "-m", `peer: ${file}`], work);
  git(["--git-dir", h!.origin, "fetch", "-q", work, "+HEAD:refs/heads/main"], h!.root);
  rmSync(work, { recursive: true, force: true });
  return git(["--git-dir", h!.origin, "rev-parse", "refs/heads/main"], h!.root);
}

test("several tickets on one repository: a base that moved leaves a reviewed ticket alone, a conflict sends it back to a rebase", { skip: !ENABLED }, async (t: TestContext) => {
  if (!flowed) return t.skip("the flow above did not run");
  const PAIR = ["T-3", "T-4"];
  const base = openMarkdownBase(h!.ticketBase);
  // The QA missions of the flow above are not played: the human releases them.
  for (const name of EXECUTORS) h!.forge(["team", "release", name]);
  for (const id of PAIR) writeOne(h!.ticketBase, id);
  const clone = `/workspace/${REPO}`;

  // Each executor plays its mission: a commit and done for a dev mission, an ok
  // for a QA, until both tickets wait for the human's review.
  const played = new Set<string>();
  const until = async (what: string, ok: () => Promise<boolean>, play: boolean) => {
    const deadline = Date.now() + DEADLINE_MS;
    while (Date.now() < deadline) {
      if (await ok()) return;
      for (const name of EXECUTORS) {
        const held = play ? await heldBy(name) : null;
        if (held === null || played.has(`${held.kind} ${held.id}`)) continue;
        if (held.kind === "dev") {
          must(`commit ${held.id}`, await h!.asAiuser(name, ["sh", "-c",
            `cd ${clone} && echo '${held.id}' > '${held.id}.txt' && git add '${held.id}.txt' && git commit -q -m '${held.id}'`]));
          must(`done ${held.id}`, await h!.asAiuser(name, ["forge-team", "done"]));
        } else if (held.kind === "qa") {
          const qa = { ticket: held.id, verdict: "ok", defects: [], ran: [`cat ${held.id}.1.txt`],
            prs: [{ subtask: `${held.id}.1`, title: `Add ${held.id}.1`, body: "A file." }] };
          must("write the QA report", await h!.asAiuser(name, ["sh", "-c", "cat > /tmp/qa.json"], JSON.stringify(qa)));
          must(`done the QA of ${held.id}`, await h!.asAiuser(name, ["forge-team", "done", "--qa-report-file", "/tmp/qa.json"]));
        } else continue;
        played.add(`${held.kind} ${held.id}`);
      }
      await pause(POLL_MS);
    }
    assert.fail([`${what}: not in ${DEADLINE_MS / 1000} s (played: ${[...played].join(", ") || "none"})`,
      raw("the orchestrator's journal", h!.inControl(["journalctl", "-u", "forge-orchestrator", "--no-pager", "-n", "50"])),
      `the ticket base:\n${dumpBase(h!.ticketBase)}`].join("\n"));
  };
  const status = async (id: string) => (await base.getTicket({ id })).status;
  await until("both tickets in human-review", async () => (await status("T-3")) === "human-review" && (await status("T-4")) === "human-review", true);

  // T-3 lands on main (a fast-forward), then a peer changes another file: T-4
  // is behind, merges cleanly, and stays as it is for three turns.
  git(["--git-dir", h!.origin, "fetch", "-q", h!.teamMirror, "+refs/heads/agent/T-3.1:refs/heads/main"], h!.root);
  commitOnOrigin("README.peer", "another file\n");
  await pause(35_000);
  assert.equal(await status("T-4"), "human-review", dumpBase(h!.ticketBase));
  for (const name of EXECUTORS) assert.equal(await heldBy(name), null, `${name} holds a mission`);

  // A peer writes T-4.1.txt on main: the same lines, a conflict. T-4 goes back
  // to dev, a rebase mission on T-4.1 is handed out.
  const tip = commitOnOrigin("T-4.1.txt", "the peer's T-4.1\n");
  let rebaser: string | null = null;
  const deadline = Date.now() + DEADLINE_MS;
  while (rebaser === null && Date.now() < deadline) {
    for (const name of EXECUTORS) {
      const held = await heldBy(name);
      if (held?.kind === "rebase" && held.id === "T-4.1") rebaser = name;
    }
    if (rebaser === null) await pause(POLL_MS);
  }
  assert.ok(rebaser, `no rebase mission for T-4.1:\n${dumpBase(h!.ticketBase)}`);
  assert.equal(await status("T-4"), "dev");
  assert.ok((await base.listComments({ ticket: "T-4" })).comments.some((c) =>
    c.author === "orchestrator" && c.text.startsWith("[forge rebase] agent/T-4.1 conflicts with origin/main")), dumpBase(h!.ticketBase));
  // The agent rebases, keeping its own side of the conflict, and reports done.
  must("rebase T-4.1", await h!.asAiuser(rebaser, ["sh", "-c",
    `cd ${clone} && git fetch -q origin && git rebase -q -X theirs origin/main`]));
  must("done the rebase", await h!.asAiuser(rebaser, ["forge-team", "done"]));
  assert.equal(branchRecord(REPO, "agent/T-4.1")?.builtOn, tip);
});

// Première installation, plan 1 (les garde-fous) : la base d'un dépôt est sa
// branche par défaut, et un dépôt vide est dit. Le miroir d'origine du harnais
// vient d'un dépôt local (son distant GitHub n'existe pas) : la branche par
// défaut est celle que vise son HEAD, et un miroir sans branche est un dépôt vide.
test("guards: a ticket made without a base starts on the repository's default branch; an empty repository is said, and no stack goes on it", { skip: !ENABLED }, async (t: TestContext) => {
  if (!flowed) return t.skip("the flow above did not run");
  const base = openMarkdownBase(h!.ticketBase);
  // Nothing of the tests above is left under way, and no executor holds a mission.
  for (const { id, status } of (await base.listTickets({})).tickets) {
    if (status !== "done" && status !== "cancelled") await base.setTicketStatus({ id, status: "cancelled" });
  }
  for (const name of EXECUTORS) h!.forge(["team", "release", name]);

  // `develop` is the default branch: the origin mirror's HEAD points to it.
  git(["--git-dir", h!.origin, "branch", "-f", "develop", "main"], h!.root);
  git(["--git-dir", h!.origin, "symbolic-ref", "HEAD", "refs/heads/develop"], h!.root);
  rmSync(join(h!.root, "mirrors", "bases.json"), { force: true });
  const made = must("create-tickets", await h!.asAiuser(CONTROL, ["forge-team", "create-tickets"],
    JSON.stringify([{ title: "On the default branch", text: "No base given.", repository: REPO, briefs: ["shop/story.md"] }])));
  const id = /T-[0-9]+/.exec(made.stdout)?.[0];
  assert.ok(id, raw("create-tickets", made));
  assert.deepEqual((await base.getTicket({ id })).repositories, [{ name: REPO, base: "develop" }]);
  await base.createSubtask({ ticket: id, repository: REPO, position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "On develop." });
  await base.setTicketStatus({ id, status: "dev" });
  let mission: { base: string; subtask: string } | null = null;
  const deadline = Date.now() + DEADLINE_MS;
  while (mission === null && Date.now() < deadline) {
    const s = JSON.parse(must("team status", h!.forge(["team", "status", "--json"])).stdout) as { members: { mission: { base: string; subtask: string } | null }[] };
    mission = s.members.map((m) => m.mission).find((m) => m?.subtask === `${id}.1`) ?? null;
    if (mission === null) await pause(POLL_MS);
  }
  assert.ok(mission, `no mission for ${id}.1:\n${dumpBase(h!.ticketBase)}`);
  assert.equal(mission.base, "origin/develop");

  // A second repository, with no commit: converge says so and converges the rest.
  const config = join(h!.root, "config", "agent-forge", "config.json");
  const raw_ = JSON.parse(readFileSync(config, "utf8"));
  raw_.project.repositories.docs = { repo: "forge-selftest/throwaway-docs" };
  writeFileSync(config, JSON.stringify(raw_));
  // The API of this suite runs in this process, with its config: the one forge-api would read again on its restart.
  cfg.project!.repositories.docs = { repo: "forge-selftest/throwaway-docs", lfs: false, specDir: null, deployKey: null, base: null };
  const docs = join(h!.root, "mirrors", "repo-docs.git");
  git(["init", "-q", "--bare", docs], h!.root);
  git(["--git-dir", docs, "remote", "add", "origin", "git@github.com:forge-selftest/throwaway-docs.git"], h!.root);
  const converged = must("team converge with an empty repository", h!.forge(["team", "converge"]));
  assert.match(converged.stderr, /docs \(forge-selftest\/throwaway-docs\) has no commit yet: push a first commit to it, then run forge sync from your machine/);
  // A ticket on it, in spec: no stack goes on a base the origin mirror does not have.
  const dir = join(h!.ticketBase, "T-90");
  mkdirSync(join(dir, "subtasks"), { recursive: true });
  writeFileSync(join(dir, "ticket.md"), "id: T-90\ntitle: On docs\nstatus: spec\npriority: 0\nrepositories: docs:main\n\nOn the empty repository.\n");
  const refused = await h!.asAiuser(CONTROL, ["forge-team", "create-stack", "T-90"], JSON.stringify([{ repository: "docs", title: "x", text: "x" }]));
  assert.notEqual(refused.status, 0, raw("create-stack on an empty repository", refused));
  assert.match(refused.stderr, /docs has no commit yet: push a first commit to it, then run forge sync from your machine/);
  assert.equal((await base.getTicket({ id: "T-90" })).status, "spec");
});
