import { test } from "node:test";
import assert from "node:assert/strict";
import { assemblePrTitle, cutOnWord, PR_TITLE_LINE_MAX, splitType, ticketTopic } from "../src/safe-text/pr-title.ts";
import { PR_TOPIC_MAX } from "../src/safe-text/pr-head.ts";

const len = (s: string) => [...s].length;

// Rule 7: the pure assembly, the form the human reads in the list of pull requests.
test("the title is type, topic, step, place; the place last and the topic before the step", () => {
  assert.equal(assemblePrTitle({ stepTitle: "feat: the host keeps them", topic: "PR titles", n: 2, total: 3 }), "feat: PR titles - the host keeps them (2/3)");
  assert.equal(assemblePrTitle({ stepTitle: "Fix(scope)!: x", topic: "PR titles", n: 1, total: 2 }), "fix: PR titles - x (1/2)");
});
test("a title with no type this program knows gets none: the line starts with the topic", () => {
  assert.equal(assemblePrTitle({ stepTitle: "wip: x", topic: "T", n: 1, total: 2 }), "T - wip: x (1/2)");
  assert.deepEqual(splitType("feature: x"), { type: "", rest: "feature: x" });
});
test("the same topic, word for word, opens every title of a ticket; the place counts up", () => {
  const titles = ["feat: a", "fix: b", "c"].map((s, i) => assemblePrTitle({ stepTitle: s, topic: "Same topic", n: i + 1, total: 3 }));
  assert.deepEqual(titles.map((t) => t.endsWith(` (${titles.indexOf(t) + 1}/3)`)), [true, true, true]);
  for (const t of titles) assert.ok(t.includes("Same topic - "));
});

// The bounds: the step is shortened first, never the topic nor the place.
test("a long step is cut on a word boundary with a mark, and the whole line fits", () => {
  const topic = "x".repeat(PR_TOPIC_MAX);
  const t = assemblePrTitle({ stepTitle: "feat: " + "word ".repeat(40), topic, n: 10, total: 12 });
  assert.ok(len(t) <= PR_TITLE_LINE_MAX, t);
  assert.ok(t.startsWith(`feat: ${topic} - word`) && t.endsWith("…" + " (10/12)"), t);
  assert.ok(!t.includes("word…") || t.includes(" word…"), t);
});
test("exactly at the limit nothing is cut, one over cuts the step only", () => {
  const base = assemblePrTitle({ stepTitle: "feat: ", topic: "Topic", n: 1, total: 2 });
  const room = PR_TITLE_LINE_MAX - len(base) - 3;
  const fits = "a".repeat(room);
  assert.equal(len(assemblePrTitle({ stepTitle: `feat: ${fits}`, topic: "Topic", n: 1, total: 2 })), PR_TITLE_LINE_MAX);
  assert.ok(!assemblePrTitle({ stepTitle: `feat: ${fits}`, topic: "Topic", n: 1, total: 2 }).includes("…"));
  const over = assemblePrTitle({ stepTitle: `feat: ${fits}b`, topic: "Topic", n: 1, total: 2 });
  assert.ok(over.includes("…") && over.startsWith("feat: Topic - ") && over.endsWith(" (1/2)") && len(over) <= PR_TITLE_LINE_MAX, over);
});
test("when not even a word of the step fits it is left out, topic and place stay", () => {
  const tight = assemblePrTitle({ stepTitle: "refactor: " + "z".repeat(60), topic: "y".repeat(PR_TITLE_LINE_MAX - 22), n: 99, total: 100 });
  assert.ok(tight.startsWith("refactor: yyy") && tight.endsWith(" (99/100)"));
  assert.ok(!tight.includes(" - "), tight);
});

test("cutOnWord: whole, on a word, a single long word, no room", () => {
  assert.equal(cutOnWord("short one", 20), "short one");
  assert.equal(cutOnWord("alpha beta gamma", 12), "alpha beta…");
  assert.equal(cutOnWord("abcdefghijklmnop", 8), "abcdefg…");
  assert.equal(cutOnWord("alpha beta", 1), "");
});

// The fallback topic: the ticket's title cut to a topic, the same everywhere.
test("the ticket title is the topic when cut to half a line, on a word boundary; a short one is kept", () => {
  assert.equal(ticketTopic("Short title"), "Short title");
  const t = ticketTopic("Pull requests of a stack: the QA hands in the goal and the topic");
  assert.ok(len(t) <= PR_TOPIC_MAX && t.endsWith("…") && !t.includes("\n"), t);
  assert.equal(t, ticketTopic("Pull requests of a stack: the QA hands in the goal and the topic"));
  assert.equal(ticketTopic("feat: Plain words"), "Plain words");
});
