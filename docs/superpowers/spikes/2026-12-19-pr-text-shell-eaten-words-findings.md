# T-85.1 — Pull request texts eaten by the shell (findings, no code)

Sources: the transcripts of the T-78 sessions kept on this host (`~/.claude/projects/-workspace-runtime/261104c5-….jsonl`, the QA of T-78), the code at `origin/main` 17ac2001. GitHub is not reachable from here (no credential, mirror only): the texts of #601 to #603 as published are **not read**; they are reproduced from the QA's own command (below), and match the brief's description.

## 1. How the QA of T-78 wrote `prs.json` (verified)

Transcript line 167 writes `qa.md` and `qa.json` with **quoted** heredocs (`cat > $dir/qa.md <<'EOF'`): safe. `prs.json` is written by a Python program fed by an **unquoted** heredoc: `python3 - <<EOF` … `json.dump(prs, open("$dir/prs.json","w"), …)` … `EOF` (the heredoc is unquoted on purpose: `$dir` has to expand). The bodies, written between double quotes inside that Python source, hold `` `error` ``, `` `agent-silent` ``, `` `containers/control/src/orchestrator/tick.ts` `` and so on. Bash runs each `` `word` `` as a command substitution before Python sees the text: the shell's own output in the same call shows it (`line 30: error: command not found`, `…tick.ts: Permission denied`), and the transcript (line 172-173, `cat prs.json`) shows the file already holding "an  session takes neither…". Re-running that exact heredoc through `bash -c` here gives the same texts: "Critical files touched: , , , : human review" in T-78.2, "( or )" in T-78.3. The model saw the holes and rewrote the file (line 183, `<<'PYEOF'`, quoted), so the texts that reached the host were probably right — but #601 to #603 left with the holes. **Not verified**: which of the two files the host stored for #601 to #603 (the transcript cannot say; the brief says the published texts had the holes).

Cause confirmed: an unquoted heredoc around text that holds backticks. Not a defect of `forge-team`, the host or `forge ship`.

## 2. How often, and which other files

- The 30 writes of `prs.json` found in this host's transcripts (24 sessions): 27 use a quoted heredoc (`<<'EOF'` or `<<'PYEOF'`), 3 an unquoted one (`prs-10`, `-14`, `-24` in my scratch numbering). Only the T-78 one has backticks in its text, hence the only one that lost words. The habit is mostly right; the failure is occasional and silent.
- Other files an agent hands to forge: `--report-file` (dev report, QA report `qa.md`), `qa.json`, `forge-team ask` / `no-object` (stdin), the Pilot's `write-mission`, `answer-request`, `comment`, `create-stack`, `create-fixes`, `create-ticket(s)`, `write-brief`, `propose-spec`, `propose-split` (stdin). The instructions show `<<'EOF'` for `answer-request` (`containers/common/skills/brief-change/SKILL.md:26`), `create-tickets` and `write-brief` (`import/SKILL.md:35,53`) and `ask`/`no-object` (`agent-instructions.md`), but **none says why** nor forbids the unquoted form; `qa/SKILL.md:32` (step 7) and `agent-instructions.md` say how to name the directory (`mktemp -d`), not how to write the files. Every one of these texts goes through the same shell risk; only the PR texts end up published under the human's name.
- No other occurrence of lost words was looked for in other stored reports (the transcripts hold only the commands, not the stored result).

## 3. `closedIssues` without `decodeBasicEntities` (`workstation/src/services/git/pr-text.ts:259`)

Holds. Nothing in the repository produces the five HTML entities: the Markdown base escapes only item headers (`containers/control/src/tickets/markdown-base.ts:72-73`); `decodeBasicEntities` guards a base that may carry them (`96631b8c`, T-60.4). With neutralization gone, forge publishes the text as the human saw it, so a decoded preview is no longer needed for `<`/`>` in a body; a title with `&lt;` would show it literally on GitHub — an adapter that escaped would have to be fixed at its side (the connector contract, `docs/connector.md`, says nothing about entities; no adapter in the repository does it). **Not verified**: any external adapter.

`closedIssues` itself: the `CLOSING` regex works on the plain text. I ran the current function (with `readings`) and the regex alone on the 42 texts below: 0 differences. They differ only on obfuscations (`Fixes &#35;12`, `Fixes&#9;#12`, `Fixes \#5`: the current version announces `#12`, `#12`, `#5`; the plain regex nothing). Without neutralization those are what GitHub shows as written; whether GitHub closes an issue on them is **not verified**; the announcement is advisory (the human reads the text). **Simplest form**: `CLOSING` on `cleanPrText`'s `${title}\n${body}`, no `readings`. One thing to say: the regex also takes `owner/repo#N` and a full issue address of **any** repository (until now those were refused before, by the reference refusal), and prints only `#N`; show the match as written (`m[0]`) so that `other/repo#5` is not announced as `#5`.

## 4. Which guard holds (5c)

Detectors tried, on code-stripped text (fenced blocks including indented ones, inline code spans removed, list markers stripped):
- empty list item: `^\s*([-*+]|\d+[.)])\s*$`;
- punctuation with nothing between: `[:,]\s*(,\s*)+([.;]|$)` or `[:,]\s+,` ("touched: , , ,");
- two or more spaces between two non-space characters, outside table rows (`\S {2,}\S`).
(`()` or "( or )" was tried and dropped: `exclusive()` appears in 19 real commit messages.)

Corpus: **39** texts a QA deposited with a safe form in this host's transcripts (the texts of the PRs of this repository, 24 sessions; the editions the human made at `forge ship` are not in it), **1759** commit messages of `main` as a prose proxy, and the **3** T-78 texts as the shell left them (reproduced, §1).
Results: 0 refused of the 39, 0 of the 1759 (after dropping `()`), 3 of the 3 T-78 texts (both "touched: , , ," and "an  session"). Synthetic: two-space ordered list (`1.  one`), a code block inside a list, a code span with two spaces, a table, a trailing hard break: accepted. Known false refusal: two spaces after a period ("Done.  Next."); the reason names the fragment and the agent rewrites. Not caught: a word eaten at the edge of a line or next to punctuation with a single space ("see `x`." gives "see ."), a text eaten whole.

**Verdict: the host refusal holds** (the Pilot's default), no false refusal on the texts we have. It is cheap: one function in `shared/src/safe-text/pr-text.ts` (the host and `forge ship` both import that file), called from `parsePrTexts`. Limits to say: the corpus is the repository's own QA texts, small; GitHub's published texts could not be read. If the human wants zero risk of a false refusal, the same function can be called by `forge ship` as an announcement instead; it is the same code either way. A refusal only costs a rewrite at `done`; an announcement leaves the holes for the human to see in the preview only.
Stays outside: `forge-team` (kit in the container, imports nothing, may be older than the host, and would duplicate the check); the other files of §2 (no guard asked; the instruction of 5b covers them).

## 5. Where the host receives the texts

- `forge-team done --pr-texts-file <file>`: `containers/common/forge-team:307-339` reads the JSON, puts it in `qa.prs`, sends the QA report.
- Host: `host/src/container-api/missions.ts:541` (`parseQaReport` → `parsePrTexts`), `:687-722`: object shape, `subtask` of the ticket, one text per sub-task, title one line / not empty / ≤ 200, body non-empty / ≤ 20000, `cleanPrText`, `checkText` for the secrets the host distributed. Then `:2105-2125` (every sub-task to ship has its text; the top covered). The refusal goes back to the agent as `done: qa.prs[i]…` and the QA rewrites the file, without redoing its work (same path as the other refusals there). This is where the guard goes (`:711-720`, after `cleanPrText`).
- Orchestrator: `containers/control/src/orchestrator/host-client.ts:224` rereads `prs`; `tick.ts:1571,1635` write the `[forge pr]` notes; the workstation reads them (`shared/src/ticket/review.ts:116` `proposalsOf`, `workstation/src/commands/git/ship.ts:288`). The orchestrator trusts the host; a guard at the host is enough.
- Not contradicted: the spec (T-85 5a/5c) holds; nothing needs `forge-team ask`.

## 6. What this changes for T-85.2 and T-85.3

- T-85.2: `closedIssues` as in §3 (no `readings`, no decoding); `decodeBasicEntities` goes (definition `workstation/src/services/git/pr-text.ts:20`, import `workstation/src/commands/git/ship.ts:14`, call `ship.ts:289`) with the `ship.ts:300` comparison.
- T-85.3: the guard in `shared/src/safe-text/pr-text.ts`, called in `parsePrTexts` (critical file `host/src/container-api/missions.ts`); test with the T-78.2 body as published ("Critical files touched: , , ,") refused, and a correct body of the same stack accepted; the instruction line in `agent-instructions.md` and `qa/SKILL.md` step 7 (the QA's `python3 - <<EOF` is the case to name: a quoted heredoc, or the Write tool, with `$dir` passed as an argument, not expanded inside the text).
