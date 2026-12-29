// The Project page (T-205.3): « Exécuteurs », « Les tickets », « Dépôts », stacked, in that order, at every width (960 px is the same page with narrower values). Every line says what is in
// place and has its gesture at its right; « › » means the gesture opens `forge project` in a terminal. Three settings are changed here (the CI, the clone of this machine, the version of the
// preparation), each with its own question or field; the key, a repository and the Studio stay at the terminal.
// Nothing above moves when something opens: the output pushes the lower part of the page down, the notes close the page, a read keeps what is open, and a page being read has the shapes of its lines in the same frame.
import { div } from "gpui-kit";
import { v_flex, type InputState } from "gpui-base";
import type { Gesture, ProjectModel, Row } from "../project/types.ts";
import type { ShellWidths } from "../state/widths.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { card } from "./project-card.ts";
import { sendAsk, type RemoveHandlers, type SendHandlers } from "./project-asks.ts";
import { outputPanel } from "./project-output.ts";
import type { PickerHandlers } from "./project-picker.ts";
import { repositoryCard } from "./project-repository.ts";
import { section } from "./project-section.ts";

const W = WORDS.projectPage;
export type ProjectHandlers = {
  onGesture(gesture: Gesture): void; onToggleRepository(name: string): void; onPickExecutor(name: string): void;
  onCiSave(): void; onCiCancel(): void; picker: PickerHandlers; send: SendHandlers; remove: RemoveHandlers;
};
/** `ciField`: the console's field of the CI being edited (what is typed lives there). */
export type ProjectView = { model: ProjectModel; widths: ShellWidths; terminalFailed: boolean; terminalUnknown: boolean; ciField: InputState | null; handlers: ProjectHandlers };

const note = (id: string, text: string, color: `#${string}`) => div().id(id).flex_none().px(12).py(8).rounded(8).border_1().border_color(COLORS.line).bg(COLORS.menu).text_size(12.5).text_color(color).child(text);
const reading = (id: string, label: string): Row => ({ id, label, value: "", mono: false, tone: "normal", detail: null, detailTone: "quiet", gestures: [], reading: true });
const READING_ROWS = { executors: ["size", "machine", "egress", "packages", "prepare"], tickets: ["connector", "briefs", "prefix", "identity"], repositories: ["access", "mode", "base"] } as const;

export function projectPage(view: ProjectView) {
  const { model, handlers } = view;
  const rows = { onGesture: handlers.onGesture, ci: { field: view.ciField, onSave: handlers.onCiSave, onCancel: handlers.onCiCancel } };
  const notes = [
    ...(model.phase === "failed" ? [note("project-unreadable", `${W.unreadable} ${model.error ?? ""}`, COLORS.warning)] : []),
    ...(model.stale !== null ? [note("project-stale", `${W.stale} ${model.stale}`, COLORS.warning)] : []),
    ...(model.omitted ? [note("project-omitted", W.omitted, COLORS.muted)] : []),
    ...(view.terminalFailed ? [note("project-terminal-failed", W.terminalFailed, COLORS.warning)] : []),
    ...(view.terminalUnknown ? [note("project-terminal-unknown", W.terminalUnknown, COLORS.warning)] : []),
  ];
  // One frame for every state, so nothing moves when the first read arrives; the notes close the page, below the sections.
  const frame = () => v_flex().id("project-page").flex_1().min_h_0().overflow_y_scrollbar().px(24).pt(8).pb(32).gap(14);
  const repositoriesSide = (): ReturnType<typeof div>[] => [div().child(W.sections.repositoriesSide), button("project-add", `${W.add} ›`, { title: W.gestureTitle }, () => handlers.onGesture({ kind: "terminal", id: "add", label: W.add }))];
  if (model.phase !== "ready") {
    const shapes = (ids: readonly string[]) => ids.map((id) => reading(id, W.rows[id as keyof typeof W.rows]));
    const body = model.phase === "reading" ? [
      section("project-executors", W.sections.executors, [div().child(W.sections.executorsSide)], [card("project-executors-card", null, shapes(READING_ROWS.executors), rows)]),
      section("project-tickets", W.sections.tickets, [], [card("project-tickets-card", null, shapes(READING_ROWS.tickets), rows)]),
      section("project-repositories", W.sections.repositories, repositoriesSide(), [card("project-repositories-card", null, shapes(READING_ROWS.repositories), rows)]),
    ] : [];
    return frame().children(body).children(notes);
  }
  const repositories = model.repositories;
  return frame()
    .child(section("project-executors", W.sections.executors, [div().child(W.sections.executorsSide)], [
      card("project-executors-card", null, model.executors.rows, rows),
      ...(model.executors.output === null ? [] : [outputPanel(model.executors.output, handlers.onPickExecutor)]),
      ...(model.executors.send === null ? [] : [sendAsk(model.executors.send, handlers.send)]),
    ]))
    .child(section("project-tickets", W.sections.tickets, [], model.tickets.rows.length === 0 ? [] : [card("project-tickets-card", null, model.tickets.rows, rows)]))
    .child(section("project-repositories", `${W.sections.repositories} · ${repositories.count}`,
      repositoriesSide(),
      repositories.cards.map((c) => repositoryCard(c, repositories.folded, { ...rows, onToggle: handlers.onToggleRepository, picker: handlers.picker, remove: handlers.remove }))))
    .children(notes);
}
