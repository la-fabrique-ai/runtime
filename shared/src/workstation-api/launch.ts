// Ce qui lance un projet dans le container d'aperçu de l'hôte (la page Lancement de la console,
// forge preview ; spec 2026-12-14-host-preview-design.md, §5.1 et §6.2) : des étapes de
// préparation, lancées dans l'ordre, puis des services, lancés ensemble, chacun dans son dossier.
// La liste vit sur l'hôte (launch.json, à côté de agents.json) : écrite une fois, chaque poste de
// l'équipe la lit. Un dossier reste dans le projet, une commande tient sur une ligne, une adresse est
// locale. Les ports sont ceux du container : chaque port relayé vers le Mac est un port que la liste
// déclare (le `url` d'un service, ses `ports`), jamais un port que la machine choisit ou qu'un service écrit.
import { z } from "zod";

// Aucun caractère de contrôle (C0, DEL, C1) ni de direction (bidi, marques, isolats) : une commande est une ligne,
// montrée telle qu'elle tourne.
const line = (max: number) => z.string().min(1).max(max)
  .refine((s) => !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(s), "one line, without control or direction characters");
const name = line(40).refine((s) => s.trim() === s, "no space at either end");
// Un chemin relatif au dossier du projet, sans `..` ni chemin absolu : "." est sa racine.
const dir = z.string().max(200).regex(/^(?:\.|[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*)$/, "a folder of the project, such as apps/web, or .")
  .refine((s) => !s.split("/").includes(".."), "no .. in the folder");
// L'adresse du service sur cette machine : le navigateur de la console ne s'ouvre que sur elle.
const url = z.string().max(300).regex(/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?(?:\/[^\s]*)?$/, "a local address, such as http://localhost:3000");

// Un port relayé : un entier de 1024 à 65535 (jamais un port réservé de la machine).
export const PORT_MIN = 1024;
export const PORT_MAX = 65535;
// Les ports relayés d'un aperçu, au plus : chacun ouvre un écouteur sur le Mac.
export const FORWARDED_MAX = 8;
const port = z.number().int().min(PORT_MIN).max(PORT_MAX);

/** The port an address names; null when it names none (an address without a port is refused for a service). */
export function urlPort(u: string): number | null {
  const m = /^https?:\/\/(?:localhost|127\.0\.0\.1):(\d{1,5})(?:\/|$)/.exec(u);
  return m === null ? null : Number(m[1]);
}

export const launchStep = z.strictObject({ name, dir: dir.optional(), run: line(1000) });
// `url` : l'adresse de la page du service dans le container, son port explicite ; `ports` : d'autres ports du même
// service à relayer, sans page (un WebSocket, une seconde API). Un service sans l'un ni l'autre reste dans le
// container (une base, une file, le SMTP de Mailpit).
export const launchService = z.strictObject({
  name, dir: dir.optional(), run: line(1000),
  url: url.refine((u) => { const p = urlPort(u); return p !== null && p >= PORT_MIN && p <= PORT_MAX; },
    `an address with its port, from ${PORT_MIN} to ${PORT_MAX}, such as http://localhost:3000`).optional(),
  ports: z.array(port).max(4).optional(),
});

/** Every port the preview forwards, in the list's order: the service, the port, and the page when it is the url's. */
export function forwardedPorts(l: { services: LaunchService[] }): { service: string; port: number; url: string | null }[] {
  return l.services.flatMap((s) => [
    ...(s.url === undefined ? [] : [{ service: s.name, port: urlPort(s.url)!, url: s.url }]),
    ...(s.ports ?? []).map((p) => ({ service: s.name, port: p, url: null })),
  ]);
}

export const launchSchema = z.strictObject({
  setup: z.array(launchStep).max(10),
  services: z.array(launchService).min(1, "at least one service").max(10),
}).refine((l) => new Set(l.services.map((s) => s.name)).size === l.services.length, "two services have the same name")
  .refine((l) => { const p = forwardedPorts(l).map((f) => f.port); return new Set(p).size === p.length; }, "two services forward the same port")
  .refine((l) => forwardedPorts(l).length <= FORWARDED_MAX, `at most ${FORWARDED_MAX} forwarded ports`);

export type LaunchStep = z.infer<typeof launchStep>;
export type LaunchService = z.infer<typeof launchService>;
export type Launch = z.infer<typeof launchSchema>;

/** The launch list, or why it is not one: the first fault, with where it is. */
export function parseLaunch(v: unknown): { launch: Launch } | { error: string } {
  const r = launchSchema.safeParse(v);
  if (r.success) return { launch: r.data };
  const i = r.error.issues[0];
  return { error: i === undefined ? "the launch list is malformed" : `${i.path.length ? i.path.map(String).join(".") + ": " : ""}${i.message}` };
}
