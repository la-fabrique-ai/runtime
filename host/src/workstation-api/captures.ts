// T-181.2 : la lecture des captures de la QA par le canal de l'humain (`ticket.read` pour la liste, `capture.read` pour une image).
// Fichier critique : ce que l'hôte garde d'un agent (host/src/container-api/captures.ts) sort ici, vers le poste, et nulle part ailleurs.
//
// Ce que l'hôte rend est une donnée : la légende est nettoyée de nouveau (elle l'a déjà été à l'écriture), l'image est rendue en
// base64 telle qu'elle est gardée, sans la décoder, et ne l'est que si elle pèse moins que la borne de la garde. L'identifiant vient
// d'une forme fermée (le schéma du verbe) et ne sert qu'à choisir un fichier que l'hôte a nommé lui-même.
import { MOCKUP_NAME, CAPTION_MAX, CAPTURE_BYTES_MAX, LABEL_MAX, NONE_NOTE_MAX, NONE_REASONS, type CaptureRecord } from "../../../shared/src/container-api/qa-captures.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { capturesRoot, cleanText, lookCapture, readCaptures } from "../container-api/captures.ts";

// Le champ `captures` de `ticket.read` : le dernier dossier, ou null quand aucun tour de QA n'en a gardé.
export function capturesFieldOf(ticket: string, root: string = capturesRoot()): Record<string, unknown> | null {
  const r: CaptureRecord | null = readCaptures(root, ticket);
  if (r === null) return null;
  return {
    round: r.round, at: r.at,
    items: r.captures.map((c) => ({ id: c.id, format: c.format, caption: cleanText(c.caption, CAPTION_MAX), subtask: c.subtask, bytes: c.bytes, width: c.width, height: c.height, ...(typeof c.mockup === "string" && MOCKUP_NAME.test(c.mockup) ? { mockup: c.mockup } : {}) })),
    refused: r.refused.map((x) => ({ label: cleanText(x.label, LABEL_MAX), reason: cleanText(x.reason, 200) })),
    none: r.none === null ? null
      : { reason: (NONE_REASONS as readonly string[]).includes(r.none.reason) ? r.none.reason : "not-given", note: cleanText(r.none.note, NONE_NOTE_MAX) },
  };
}

// T-232 : la marque « écran non regardé » du dernier dossier de la QA, posée par l'hôte à l'écriture du dossier ; vrai ou absent.
export function screenUnseenOf(ticket: string, root?: string): true | undefined {
  try {
    return readCaptures(root ?? capturesRoot(), ticket)?.screenUnseen === true ? true : undefined;
  } catch {
    return undefined;
  }
}

// `capture.read` : une image, ses octets en base64 ; trois refus de code stable.
export function readCapture(params: Params<"capture.read">, root: string = capturesRoot()): Result<"capture.read"> {
  const look = lookCapture(root, params.id, params.capture);
  if (look.kind === "erased") throw new RpcError("capture-erased", `${params.id} is finished or cancelled: its captures were erased`);
  if (look.kind === "unknown") throw new RpcError("capture-unknown", `${params.id} has no such capture in its last QA folder`);
  if (look.kind === "too-large") throw new RpcError("capture-too-large", `the capture is heavier than ${CAPTURE_BYTES_MAX} bytes: the channel does not carry it`);
  const { entry, bytes } = look;
  return { id: entry.id, format: entry.format, bytes: bytes.length, width: entry.width, height: entry.height, data: bytes.toString("base64") };
}
