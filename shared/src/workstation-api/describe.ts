// Ce que demande un verbe du protocole, lu dans son schéma (design de la petite CLI, §6) : chaque clé
// de ses paramètres, son genre (un texte, un oui ou non, un choix, ou autre chose que la boucle de forge
// ne sait pas demander) et si elle est facultative. La boucle s'en sert pour savoir ce qui manque à
// une action de ticket.read ; un verbe que ce checkout ne connaît pas (un hôte plus récent) n'a pas de
// schéma.
import { z } from "zod";
import { VERBS } from "./verbs.ts";

export type ParamInfo = { key: string; kind: "text" | "boolean" | "choice" | "other"; optional: boolean; choices?: string[] };

const spec = (verb: string) => (Object.hasOwn(VERBS, verb) ? VERBS[verb as keyof typeof VERBS] : null);

/** The keys of a verb's parameters, by kind; null when this checkout does not know the verb. */
export function describeParams(verb: string): ParamInfo[] | null {
  const s = spec(verb);
  if (s === null) return null;
  const params: z.ZodType = s.params;
  if (!(params instanceof z.ZodObject)) return [];
  return Object.entries(params.shape as Record<string, z.ZodType>).map(([key, schema]) => {
    const optional = schema instanceof z.ZodOptional;
    const inner = optional ? (schema as z.ZodOptional<z.ZodType>).unwrap() : schema;
    if (inner instanceof z.ZodString) return { key, kind: "text", optional };
    if (inner instanceof z.ZodBoolean) return { key, kind: "boolean", optional };
    if (inner instanceof z.ZodLiteral && [...inner.values].every((v) => v === true)) return { key, kind: "boolean", optional };
    if (inner instanceof z.ZodEnum) return { key, kind: "choice", optional, choices: (inner.options as unknown[]).map(String) };
    return { key, kind: "other", optional };
  });
}

/** Whether a verb reads or writes; null when this checkout does not know it. */
export function kindOf(verb: string): "read" | "write" | null {
  return spec(verb)?.kind ?? null;
}
