# The columns of a Studio database, read and written

**Goal:** a brief filed in a Studio database shows its column values in the header of its file, and a human can write
them with one command.

**Contract:** the delivered Studio (`docs/api-v1.md`, "Valeurs de colonne" and "Format d'échange"). A value moves
`propertiesRevision`, never `updatedAt` nor `revision`. The header lines are a mirror that nobody reads back.

## Reading

1. **Format.** A document is read with `format=document-properties`. A 400 falls back to `format=document`, remembered for
   the rest of the pass only once the plain read succeeded. An answer over 1 MiB falls back too, for that document.
2. **Header.** Columns are accepted only after the line `studio-properties-revision`, which the Studio writes just before
   them; a foreign line anywhere else is still refused. The `studio-` lines keep their bounds. When the file is written, a
   column value loses its hidden characters and is cut to fit (`shared/src/ticket/studio-columns.ts`); the text under the
   header is never touched.
3. **A header with no closing line** stays as it is, on both sides.
4. **What triggers a read.** `propertiesRevision` in the list, kept in the state, compared like `updatedAt`.
5. **Quota (300 requests a minute, per token).** Reads that no change of text asked for are bounded to 100 a minute, and
   documents not synced yet to 100 a minute, each on its own count. The rest waits for the next passes.
6. **A changed column is not a new version of the brief.** The brief is the whole database, so a version moved by one cell
   would refuse the pushes of every row. The tickets of that file are told, since agents read these lines
   (`columnsMoved`, `host/src/services/briefs/write.ts`), and a push does not take older column lines for a text change.

## Writing

`forge briefs set-columns <set>/<path>.md '<json>'` → verb `briefs.columns` (capability `briefs.columns`) → reserved
channel `brief-columns` → `PATCH specs/{id}` with `properties` and `propertiesRevision`.

- The human only: the Pilot's channel and an executor have no such verb.
- Nothing is queued: a refusal (`invalid_properties`) is said once, to the person who asked.
- The current values are read first, then written with their revision. `properties_conflict`: read again, sent again, three
  attempts at most. The answer names each value that was replaced; `expect` refuses instead when the revision is another.
- The command never writes the state of the sync; the next pass sees the new `propertiesRevision` and refreshes the file.

## Out of scope

Unknown document types and received files (two other pull requests); creating a row with values; columns, options and
views, which are made in the Studio.
