// The text boundary between an agent's words and the developer's terminal:
// no control character gets through, so no escape sequence either.
import { test } from "node:test";
import assert from "node:assert/strict";
import { printable, printableText } from "../src/safe-text/printable.ts";

test("printable drops every control character (C0, DEL, C1) and lets ordinary text through", () => {
  assert.equal(printable("é\x1b[2Jà\x00\x07\x7f\x9b31m\n\tç"), "é[2Jà31mç");
});

test("printableText keeps the line break and the tab, drops the other control characters", () => {
  // The carriage return too: it would let a text rewrite the line already printed.
  assert.equal(printableText("é\nà\t\x1b[2Jç\r\x00\x07\x7f\x9b"), "é\nà\t[2Jç");
});
