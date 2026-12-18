# What GitHub does with four forms the PR-text checks do not read (T-68)

Findings only, no code change. File: `workstation/src/services/git/pr-text.ts`.

Method: CommonMark 0.31 for the character references, and a trial on github.com
with the markdown renderer (`POST https://api.github.com/markdown`, mode `gfm`,
context `la-fabrique-ai/runtime`, unauthenticated, 2026-12-18). The renderer
shows what GitHub turns into a link. **Not tried:** closing an issue (needs a
merged pull request), notifications (need an account) and `GH-12` as an autolink
(needs a repository with an autolink prefix); those rest on GitHub's documentation.

| # | Form | GitHub renders | Code today | Consequence |
|---|------|----------------|------------|-------------|
| 1 | `Fixes GH-12` | plain text on this repository (no autolink prefix defined). Where one is defined, closing keywords apply to it (not tried). | `CLOSING` `pr-text.ts:244-247` knows `#N`, `owner/repo#N`, an issue address only | `closedIssues` (`:250-254`) does not announce it. Read `GH-N`; a false announcement is accepted. |
| 2 | `x/octocat/Hello-World#1` (also `/octocat/…`, `a/octocat/…`) | the inner `octocat/Hello-World#1` **is linked** (the `x/` stays text) | lookbehind `(?<![A-Za-z0-9/])` `pr-text.ts:37` skips a reference preceded by `/` | **Bypass proven**: another repository passes `prTextProblems` (`:227-229`). Refuse. |
| 3a | `octocat@<sha>` (user@sha) | plain text, not a link (GitHub documents `user@sha` for forks; not reproduced) | not matched `:37` | Not proven harmless: doubt is refused (human rule). |
| 3b | `https://github.com/o/r/blob\|tree/…` | a plain link, no reference | not matched `:36` | Shows another repository's content: refuse (human rule). |
| 3c | `https://github.com/o/r/compare/a...b` | **linked as a reference**, rendered `o/r@a...b` | not matched `:36` | **Bypass proven**. Refuse. |
| 3d | `github.com/o/r/tree/…` without scheme | plain text | not matched | Harmless; refusing it too is accepted. |
| 4 | `&#9;` `&#10;` | CommonMark: a tab and a line feed. Tried: both decoded; text after `&#9;` (`&#9;#1`) is read as a reference to this repository. | `decodeOne` `pr-text.ts:193` decodes only code points ≥ 0x20, so `Fixes&#9;#12` is not seen by `CLOSING` (`[ \t]+`, `:245`) | Decode 9 and 10 in `readings` (`:205-209`). Published text keeps them as `&amp;#9;` (neutralizer `:121`): only the second reading changes. |

Security note (report only, never GitHub): only #2 and #3c let another
repository's reference through today; #1 and #4 are announcement gaps.
