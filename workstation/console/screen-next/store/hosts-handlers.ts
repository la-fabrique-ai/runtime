// What a click on the Hosts page does (T-210.3): « Voir la sortie » reads here, « Ouvrir la page Projet » shows the host then its page, and the gestures « › » open `forge` in a terminal on the
// argv the engine wrote (checked again by the decide store: the exact shape of its kind, the host an alias). « Ajouter un hôte » names no host. Nothing here calls Herdr.
import type { HostGesture } from "../hosts/types.ts";
import type { HostsHandlers } from "../shell/hosts-page.ts";
import type { DeliveryKind } from "../ticket/terminal-argv.ts";
import { WORDS } from "../words.ts";
import type { DecideStore } from "./decide-store.ts";
import type { HostsStore } from "./hosts-store.ts";
import type { ShellStore } from "./shell-store.ts";

export function hostsHandlers(s: { hosts: HostsStore; decide: DecideStore; shell: ShellStore }, openProjectPage: () => void): HostsHandlers {
  const onGesture = (host: string, gesture: HostGesture): void => {
    if (gesture.kind === "here") {
      if (gesture.id === "output") return s.hosts.toggleOutput(host);
      if (gesture.id === "reopen") return void s.hosts.gestures.reopen(host);
      if (gesture.id === "detach") return s.hosts.gestures.askDetach(host);
      return void s.hosts.gestures.togglePicker(host);
    }
    if (gesture.kind === "page") { if (s.shell.shownProjects.some((p) => p.host === host)) s.shell.choose(host); s.hosts.close(); return openProjectPage(); }
    const kind: DeliveryKind = gesture.id === "install" ? "install-host" : gesture.id === "remove" ? "remove-host" : gesture.id;
    void s.decide.open(kind, host, "", host, gesture.argv, WORDS.hostsPage.terminalTitle(gesture.argv[1] ?? "", host));
  };
  const onAdd = (which: "attach" | "install-new"): void => {
    const argv = s.hosts.model().add[which === "attach" ? "attach" : "install"];
    s.hosts.closeAdd();
    if (argv !== null) void s.decide.open(which, "", "", "", argv, WORDS.hostsPage.terminalTitle(argv[1] ?? "", null));
  };
  const g = s.hosts.gestures;
  return {
    onGesture, onDetachCancel: (host) => g.cancelDetach(host), onDetachConfirm: (host) => { void g.confirmDetach(host); },
    picker: { onSelect: (host, name) => g.select(host, name), onOpen: (host, name) => g.openFolder(host, name), onParent: (host) => g.parentFolder(host), onChoose: (host) => { void g.choose(host); } },
    onAddToggle: () => s.hosts.toggleAdd(), onAdd,
  };
}
