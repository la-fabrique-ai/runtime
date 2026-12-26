import { EnvelopeError, formatEnvelope, parseHeaderFile } from "../../../../shared/src/ticket/envelope.ts";
import { ConnectorError } from "../../../../shared/src/ticket/model.ts";

// Dans un fichier de la base des tickets, une clé est en minuscules et tirets,
// sous l'ancienne forme comme dans l'enveloppe (qui, seule, en permet d'autres).
const KEY = /^[a-z][a-z-]*$/;

// Un fichier à en-tête de la base : l'enveloppe `---` … `---` puis le corps, ou
// l'ancienne forme (`clé: valeur` dès le premier octet, une ligne vide, le
// corps), qu'un fichier écrit avant garde jusqu'à sa prochaine écriture.
export function parseDocument(text: string): { fields: Record<string, string>; body: string } {
  let read;
  try {
    read = parseHeaderFile(text);
  } catch (e) {
    if (e instanceof EnvelopeError) throw new ConnectorError(e.message);
    throw e;
  }
  const fields: Record<string, string> = {};
  for (const [i, [key, value]] of read.fields.entries()) {
    // Le numéro, pas la ligne : elle peut être du texte libre, qui finirait dans le journal de l'orchestrateur.
    if (!KEY.test(key)) throw new ConnectorError(`header line ${i + 1} is not "key: value"`);
    fields[key] = value;
  }
  return { fields, body: read.body };
}

// Toujours l'enveloppe : un fichier ancien change de forme quand il est réécrit.
export function formatDocument(fields: Record<string, string>, body: string): string {
  for (const key of Object.keys(fields)) {
    if (!KEY.test(key)) throw new ConnectorError(`invalid header key: ${JSON.stringify(key)}`);
  }
  try {
    return formatEnvelope(Object.entries(fields), body);
  } catch (e) {
    if (e instanceof EnvelopeError) throw new ConnectorError(e.message);
    throw e;
  }
}
