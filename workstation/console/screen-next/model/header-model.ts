// The header every page shares: the page's title, one line (the project and what the page counts), and the gestures of the page.
import { ageMs, ageWords } from "../state/since.ts";
import type { ShellStore } from "../store/shell-store.ts";

export type HeaderModel = { title: "you"; summary: { kind: "reading"; project: string | null } | { kind: "none" } | { kind: "count"; project: string | null; count: number; held: number; oldestAge: string | null } | { kind: "unreadable"; project: string | null } };

export function headerModel(store: ShellStore, now: number): HeaderModel {
  const host = store.host;
  const project = store.projects.phase === "ready" ? store.projects.value.find((p) => p.host === host)?.name ?? null : null;
  if (host === null) return { title: "you", summary: { kind: "none" } };
  const you = store.you.get(host);
  if (you?.phase === "ready") {
    const age = ageMs(you.value.oldest, now);
    return { title: "you", summary: { kind: "count", project, count: you.value.count, held: you.value.held, oldestAge: age === null ? null : ageWords(age) } };
  }
  if (you?.phase === "failed") return { title: "you", summary: { kind: "unreadable", project } };
  return { title: "you", summary: { kind: "reading", project } };
}
