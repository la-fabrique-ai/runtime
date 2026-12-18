import { test } from "node:test";
import assert from "node:assert/strict";
import { createClackPrompt } from "../src/ui/clack-prompt.ts";

// Rule 6 (a bug that happened): an editor that returns before the human saved (`code` without `-w`) left the
// file as forge wrote it; the text must come back whole, never empty. `true` is such an editor: it changes nothing.
test("an editor that changes nothing gives back the pre-filled text, whole", async () => {
  const saved = [process.env.VISUAL, process.env.EDITOR];
  process.env.VISUAL = "true";
  try {
    const prompt = createClackPrompt({ isTTY: true } as unknown as NodeJS.ReadableStream);
    assert.equal(await prompt.edit!("Text", "title\n\nbody line\n"), "title\n\nbody line\n");
  } finally {
    [process.env.VISUAL, process.env.EDITOR] = saved as [string, string];
    if (saved[0] === undefined) delete process.env.VISUAL;
    if (saved[1] === undefined) delete process.env.EDITOR;
  }
});
