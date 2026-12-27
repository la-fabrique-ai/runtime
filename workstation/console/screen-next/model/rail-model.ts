// The rail of the hosts: one item per host, its initials, its count of what waits, whether it is the one shown, whether it can be read.
import type { ShellStore } from "../store/shell-store.ts";

/** A count as the shell draws it: not known yet (grey shape, same size), a number (nothing waits is no pastille, unless tickets of unknown state remain: a discreet « ? » or « n+ » says it), or the host is not readable. */
export type CountView = { kind: "loading" } | { kind: "n"; n: number; unknown: number } | { kind: "unreadable" };

export type RailItem = { host: string; name: string; initials: string; count: CountView; chosen: boolean; unreadable: boolean; old: boolean };
export type RailModel =
  | { state: "loading" }
  | { state: "unreadable"; error: string }
  | { state: "none" }
  | { state: "hosts"; items: RailItem[] };

export const initialsOf = (name: string): string => [...name.trim()].slice(0, 2).join("").toLowerCase() || "?";

export function countOf(store: ShellStore, host: string): CountView {
  const you = store.you.get(host);
  if (you?.phase === "ready") return { kind: "n", n: you.value.count, unknown: you.value.unknown };
  if (you?.phase === "failed") return { kind: "unreadable" };
  return { kind: "loading" };
}

export function railModel(store: ShellStore): RailModel {
  const { projects } = store;
  if (projects.phase === "loading") return { state: "loading" };
  if (projects.phase === "failed") return { state: "unreadable", error: projects.error };
  if (projects.value.length === 0) return { state: "none" };
  const shown = store.host;
  return {
    state: "hosts",
    items: store.shownProjects.map((project) => {
      const count = countOf(store, project.host);
      const you = store.you.get(project.host);
      return {
        host: project.host, name: project.name, initials: initialsOf(project.name), count, chosen: project.host === shown,
        // Unreadable: the host's last read failed and nothing earlier is kept, or the engine says it cannot be reached.
        unreadable: count.kind === "unreadable" || project.reachable === false || (you?.phase === "ready" && you.stale),
        old: you?.phase === "ready" && you.stale,
      };
    }),
  };
}
