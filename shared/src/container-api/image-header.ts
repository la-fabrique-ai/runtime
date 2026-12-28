// L'en-tête d'une image : sa signature (PNG, JPEG) et ses dimensions, lues dans l'en-tête seul (rien n'est décodé ni redimensionné).
// Une seule définition, lue par l'hôte (les captures de la QA, `brief.read`) et par le moteur de la console, qui revérifie ce que
// l'hôte lui donne avant de le garder.
import { CAPTURE_SIDE_MAX, type CaptureFormat } from "./qa-captures.ts";

export type Inspected = { format: CaptureFormat; width: number; height: number } | { refused: string };
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
export const NOT_AN_IMAGE = "not a PNG or JPEG image (judged by its content, not its name)";
const UNREADABLE = "the dimensions of the image cannot be read";

export function inspectImage(buf: Buffer): Inspected {
  let format: CaptureFormat;
  let width: number;
  let height: number;
  if (buf.length >= 24 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    // Le premier bloc d'un PNG est IHDR : largeur et hauteur, 4 octets chacune.
    if (buf.toString("latin1", 12, 16) !== "IHDR") return { refused: UNREADABLE };
    format = "png";
    width = buf.readUInt32BE(16);
    height = buf.readUInt32BE(20);
  } else if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    // Un JPEG : les marqueurs se suivent jusqu'au premier SOF, qui porte la hauteur puis la largeur.
    format = "jpeg";
    let at = 2;
    let found: { w: number; h: number } | null = null;
    while (at + 4 <= buf.length && found === null) {
      if (buf[at] !== 0xff) break;
      const marker = buf[at + 1]!;
      if (marker === 0xff) { at += 1; continue; }
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; }
      const length = buf.readUInt16BE(at + 2);
      if (length < 2) break;
      if (SOF.has(marker)) {
        if (at + 9 > buf.length) break;
        found = { h: buf.readUInt16BE(at + 5), w: buf.readUInt16BE(at + 7) };
        break;
      }
      at += 2 + length;
    }
    if (found === null) return { refused: UNREADABLE };
    ({ w: width, h: height } = found);
  } else {
    return { refused: NOT_AN_IMAGE };
  }
  if (width < 1 || height < 1) return { refused: UNREADABLE };
  if (width > CAPTURE_SIDE_MAX || height > CAPTURE_SIDE_MAX) return { refused: `larger than ${CAPTURE_SIDE_MAX} px on a side` };
  return { format, width, height };
}
