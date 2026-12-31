// The sample QA captures of the test console (T-181.2): two invented screens drawn here as PNG bytes (no file in the repository, no real
// screen, no name or address), listed the way the host's `ticket.read` lists them, and served to the engine's cache without a host.
import { crc32, deflateSync } from "node:zlib";

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** A PNG of `width` x `height`: a dark page, a header bar and `rows` rows of a list, `accent` coloured. */
export function samplePng(width: number, height: number, rows: number, accent: [number, number, number]): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const line = y * (width * 3 + 1);
    raw[line] = 0;
    const header = y < height / 8;
    const row = !header && y > height / 6 && Math.floor((y - height / 6) / (height / (rows + 2))) < rows && Math.floor((y - height / 6) % (height / (rows + 2))) < height / (rows + 2) - 8;
    for (let x = 0; x < width; x++) {
      const bar = row && x > width / 12 && x < (width * (7 + (Math.floor(y / 40) % 4))) / 12;
      const [r, g, b] = header ? [44, 49, 57] : bar ? accent : [28, 32, 41];
      raw[line + 1 + x * 3] = r; raw[line + 2 + x * 3] = g; raw[line + 3 + x * 3] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const A = "a1b2c3d4e5f60718293a4b5c";
const B = "0f1e2d3c4b5a69788796a5b4";
export const IMAGES: Record<string, Buffer> = { [A]: samplePng(1280, 820, 6, [77, 212, 174]), [B]: samplePng(390, 760, 5, [107, 108, 245]) };

/** The field `captures` of the host's `ticket.read` for the sample ticket T-2 (a QA of one round, two images). */
export const T2_CAPTURES = {
  round: 1, at: "2026-01-02T09:30:00Z", refused: [], none: null,
  items: [
    { id: A, format: "png", caption: "The list page at 1280 pixels", subtask: "T-2.2", bytes: IMAGES[A]!.length, width: 1280, height: 820, mockup: "mockup.png" },
    { id: B, format: "png", caption: "The list page on a phone", subtask: null, bytes: IMAGES[B]!.length, width: 390, height: 760 },
  ],
};
