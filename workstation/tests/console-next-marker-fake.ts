// T-246.1: a fake of the engine's marker (and of the terminal's script that writes it), for the tests of the decide store: no file, no terminal, no delay. `begin` gives a path and the script
// « starts » (running); the test then says what the command did (`finish`, `damage`), and `restart` is a new store over the same memory (the console's addresses gone, the engine's index kept).
import type { Marker, MarkerReading } from "../console/screen-next/store/decide-store.ts";

export function fakeMarker() {
  const slots = new Map<string, MarkerReading>();
  const begun: string[] = [];
  let broken = false;
  const marker: Marker = {
    async begin(slot) { begun.push(slot); slots.set(slot, { state: "running" }); return `/m/${begun.length}`; },
    async read(slot) { return broken ? null : (slots.get(slot) ?? { state: "none" }); },
    async address(slot, address) { const r = slots.get(slot); if (r !== undefined) slots.set(slot, { ...r, address }); },
  };
  return {
    marker, begun,
    finish: (slot: string) => { slots.set(slot, { ...slots.get(slot), state: "finished" }); },
    set: (slot: string, r: MarkerReading) => { slots.set(slot, r); },
    breakReading: (v = true) => { broken = v; },
  };
}
