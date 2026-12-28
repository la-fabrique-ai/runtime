// What a click on the Project page does (T-206.3): the gestures that act here are told by their id (`<op>:<repository>`) and each goes to the store that keeps what it opens. The gestures that
// open the terminal (the key, a mode, the base, the Studio, « Ajouter un dépôt ») go to `openTerminal`, and so does the yes of « Retirer ». Nothing here calls Herdr.
import { splitGesture } from "../project/edit-types.ts";
import type { Gesture } from "../project/types.ts";
import type { ProjectHandlers } from "../shell/project-page.ts";
import type { ProjectStore } from "./project-store.ts";

export function projectHandlers(project: ProjectStore, openTerminal: () => void): ProjectHandlers {
  const edits = project.edits;
  const onGesture = (gesture: Gesture): void => {
    if (gesture.kind === "terminal") return openTerminal();
    if (gesture.id === "output") return project.toggleOutput();
    const g = splitGesture(gesture.id);
    if (g === null) return;
    if (g.op === "ci-edit") return edits.openCi(g.name);
    if (g.op === "clone-pick") return void edits.openPicker(g.name);
    if (g.op === "send") return void edits.askSend(g.name);
    if (g.op === "remove") return edits.askRemove(g.name);
  };
  return {
    onGesture, onToggleRepository: (name) => project.toggleRepository(name), onPickExecutor: (name) => project.pickExecutor(name),
    onCiSave: () => void edits.saveCi(), onCiCancel: () => edits.cancelCi(),
    picker: { onSelect: (name) => edits.select(name), onOpen: (name) => edits.openFolder(name), onParent: () => edits.parentFolder(), onChoose: () => void edits.choose() },
    send: { onConfirm: () => void edits.confirmSend(), onCancel: () => edits.cancelSend() },
    remove: { onYes: () => { if (edits.confirmRemove()) openTerminal(); }, onNo: () => edits.cancelRemove() },
  };
}
