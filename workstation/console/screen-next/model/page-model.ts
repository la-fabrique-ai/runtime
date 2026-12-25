// What the page area holds. Until « À vous » arrives (the next piece) the page says so, and the page says the same thing a host could not
// be read, or no host is known: the first launch sends the human to the old console for now.
import type { ShellStore } from "../store/shell-store.ts";

export type PageModel =
  | { state: "reading" }
  | { state: "no-host" }
  | { state: "engine-unreadable"; error: string }
  | { state: "host-unreadable"; error: string }
  | { state: "not-yet" };

export function pageModel(store: ShellStore): PageModel {
  const { projects } = store;
  if (projects.phase === "loading") return { state: "reading" };
  if (projects.phase === "failed") return { state: "engine-unreadable", error: projects.error };
  if (projects.value.length === 0) return { state: "no-host" };
  const host = store.host;
  const you = host === null ? undefined : store.you.get(host);
  if (you?.phase === "failed") return { state: "host-unreadable", error: you.error };
  return { state: "not-yet" };
}
