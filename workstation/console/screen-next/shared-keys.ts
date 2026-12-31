// The shared keys (`setShared`) of the new console: one prefix of its own, `next.`. The old console owns the `console.*` keys; the new one
// never reads nor writes one (tests/console-next-boundary.test.ts). The old console reads `OPEN_OLD` once, at a switch (T-170.3).
export const KEY_PREFIX = "next.";
/** What the new console asks the old one to open when it switches to it: a value of `parseOldTarget`, or nothing. */
export const OPEN_OLD = `${KEY_PREFIX}openOld`;
/** The host chosen on the rail (its alias); another host that is no longer offered gives way to the first one. */
export const HOST = `${KEY_PREFIX}host`;
/** The page of a ticket (T-171): the last one opened by host (`{ [host]: key }`), the tab by ticket (`{ ["host/key"]: tab }`), and the Pilot's panel (`{ open, host, ticket }`). All three are kept by this module and read back as data: a value that is not of the form is ignored. */
export const TICKET = `${KEY_PREFIX}ticket`;
export const TABS = `${KEY_PREFIX}tabs`;
export const PILOT_PANEL = `${KEY_PREFIX}pilotPanel`;
/** The page shown when the console starts: `"tickets"` for the page « Tickets », `"briefs"` for « Briefs », `"team"` for « Équipe », `"pilot"` for « Pilote », else « À vous » (a value that is not one of them is ignored). */
export const PAGE = `${KEY_PREFIX}page`;
/** The view of the queue on the page « Équipe »: `"priority"` (« Par priorité »), later `"dependencies"` (« Dépendances »); a value that is not one of them is ignored. */
export const TEAM_VIEW = `${KEY_PREFIX}teamView`;
/** The boxes the human ticks on the « QA » tab (T-180.1): `{ ["host/key"]: { dossier, done } }`, for this machine and this human alone: they go to no host, decide no gesture and are no proof of a review. */
export const QA_CHECKS = `${KEY_PREFIX}qaChecks`;
/** The steps of the walkthrough the human has seen (T-180.3): `{ ["host/key"]: { commit, seen } }`, by ticket and by the commit of the walkthrough, for this machine and this human alone: they go to no host, decide no gesture and are no proof of a review. */
export const TOUR_SEEN = `${KEY_PREFIX}tourSeen`;
/** The page « Pilote » in blocks (T-201.1): the snapshot the copy that draws the page writes for the parts (menu, head, column), and the intent a part writes back. Closed forms, read by `pilot/part-state.ts`; a value that is not of the form is ignored. */
export const PILOT_PART = `${KEY_PREFIX}pilotPart`;
export const PILOT_INTENT = `${KEY_PREFIX}pilotIntent`;
/** A ticket page to open at the start, with no click, for the test console of `shot.sh` (T-231.2): `{ ticket: "T-1", tab?: "qa" }`, read once; nothing in the console writes it. A value that is not of the form, or a tab that is not one of the page's, is ignored. */
export const OPEN_AT = `${KEY_PREFIX}openAt`;
/** A page of a ticket to open at the start, once (T-249): `{ host, ticket, tab, menu? }`, `menu: "approve"` opening the menu of the approval button. Read and cleared at the start; the sample states (`sample/states.ts`) set it so that a capture can show a ticket without a click. A value that is not of the form is ignored. */
export const START_AT = `${KEY_PREFIX}startAt`;
