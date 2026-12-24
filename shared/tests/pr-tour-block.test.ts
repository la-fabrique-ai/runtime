import { test } from "node:test";
import assert from "node:assert/strict";
import {
  pathAddress, tourBlock, tourBlockPreview, tourBlockRoom, withTourBlock, withoutTourBlock, TOUR_BLOCK_MAX, TOUR_HEADING,
  type TourBlockInput,
} from "../src/safe-text/pr-tour-block.ts";
import { AUTHOR_LINE } from "../src/safe-text/pr-text.ts";

// T-156: the summary of the walkthrough is the one block of a pull request text added after the checks and the one place where a
// link stays clickable (rule 1, a boundary: what an agent's text may do on GitHub without a click). Composed from data only.
const OR = "acme/widgets";
const COMMIT = "a".repeat(40);
const input = (over: Partial<TourBlockInput> = {}): TourBlockInput => ({
  ticket: "T-9", ownerRepo: OR, testedCommit: COMMIT, complete: true,
  steps: [{ title: "Read the parser", sensitivity: "high", files: ["src/a.ts", "docs/b.md"] }], ...over,
});
const links = (paths: string[]) => ({ commit: COMMIT, linkable: new Set(paths) });
const final = (i: TourBlockInput, l: ReturnType<typeof links> | null, room = TOUR_BLOCK_MAX): string => {
  const r = tourBlock(i, tourBlockPreview(i, room), l, room);
  assert.ok(r.ok);
  return r.text;
};
// Every address that is a link in the block.
const addresses = (text: string): string[] => [...text.matchAll(/\]\(([^)]*)\)/g)].map((m) => m[1]!);

test("a link, a mention or a closing word written in a step title comes out inert, and the block holds no link of it", () => {
  const evil = "see [here](https://evil.example/x) cc @octocat fixes #12 ![i](https://evil.example/p.png) <a href=\"https://evil.example\">z</a>";
  const text = final(input({ steps: [{ title: evil, sensitivity: "low", files: ["src/a.ts"] }] }), links(["src/a.ts"]));
  assert.ok(!text.includes("](https://evil"), text);
  assert.ok(!text.includes("<a href"), text);
  assert.ok(!/@octocat/.test(text.replace(/<code>[^<]*<\/code>/g, "")), text);
  assert.ok(!/fixes #12/.test(text), text);
  for (const a of addresses(text)) assert.ok(a.startsWith(`https://github.com/${OR}/blob/${COMMIT}/`), a);
});

test("a bare address, a www address and an e-mail address in a step title are not links in the block, together or alone", () => {
  const forms = ["https://evil.example/login", "http://evil.example/x", "www.evil.example", "a@b.example"];
  for (const title of [`Check ${forms[0]} and ${forms[2]} and ${forms[3]} now`, ...forms.map((f) => `Check ${f} now`)]) {
    const text = final(input({ steps: [{ title, sensitivity: "low", files: [] }] }), null);
    // What GitHub would link: an address that stands outside a code element.
    const outside = text.replace(/<code>.*?<\/code>/g, "");
    assert.ok(!/https?:\/\/|www\.|\S@\S/i.test(outside), text);
    assert.ok(text.includes("Check ") && text.includes(" now"), text);
  }
});

test("every link of the block is the repository, the published commit and a path; none leaves the repository", () => {
  const text = final(input(), links(["src/a.ts", "docs/b.md"]));
  assert.deepEqual(addresses(text), [`https://github.com/${OR}/blob/${COMMIT}/src/a.ts`, `https://github.com/${OR}/blob/${COMMIT}/docs/b.md`]);
  // A repository that is not owner/name, or a commit that is not hex: no link.
  assert.deepEqual(addresses(final(input({ ownerRepo: "evil.example/x)(y z" }), links(["src/a.ts"]))), []);
  const bad = tourBlock(input(), tourBlockPreview(input(), 6000), { commit: "main", linkable: new Set(["src/a.ts"]) }, 6000);
  assert.ok(bad.ok && addresses(bad.text).length === 0);
});

test("a path with Markdown characters is encoded segment by segment and cannot leave its link", () => {
  const p = "dir (1)/it's!*#?%.md";
  const address = pathAddress(OR, COMMIT, p)!;
  assert.equal(address, `https://github.com/${OR}/blob/${COMMIT}/dir%20%281%29/it%27s%21%2A%23%3F%25.md`);
  const text = final(input({ steps: [{ title: "x", sensitivity: "normal", files: [p, "a]b[c](d).md"] }] }), links([p, "a]b[c](d).md"]));
  assert.equal(addresses(text).length, 2);
  for (const a of addresses(text)) assert.ok(/^[A-Za-z0-9:/._%-]+$/.test(a), a);
});

test("a path that cannot be encoded safely is shown as inert text, without a link", () => {
  const paths = ["a\nb.md", "a`b.md", "a\u0007b.md", "../x", "a//b", "/abs"];
  const text = final(input({ steps: [{ title: "x", sensitivity: "normal", files: paths }] }), links(paths));
  assert.deepEqual(addresses(text), []);
  assert.ok(text.split("\n").every((l) => !l.includes("`")), text);
  assert.equal(text.split("\n").filter((l) => l.startsWith("  - <code>")).length, paths.length);
});

test("without links (the published tree is not the tested one) the block holds no link, only titles, sensitivity and inert names", () => {
  const text = final(input(), null);
  assert.deepEqual(addresses(text), []);
  assert.ok(text.includes("**high**") && text.includes("<code>src/a.ts</code>"));
  // A file the published commit does not hold as it was tested is shown without a link, the others keep theirs.
  assert.equal(addresses(final(input(), links(["src/a.ts"]))).length, 1);
});

test("the block is cut at its bound with a mark that points to the ticket, and against the room the text leaves", () => {
  const many = input({ steps: Array.from({ length: 400 }, (_, i) => ({ title: `Step number ${i}`, sensitivity: "normal" as const, files: ["src/a.ts"] })) });
  const text = final(many, links(["src/a.ts"]));
  assert.ok([...text].length <= TOUR_BLOCK_MAX, String([...text].length));
  assert.ok(text.endsWith("(forge ticket T-9)."), text.slice(-120));
  assert.ok(!text.includes("Step number 399"));
  // The room: the body of the QA at its bound leaves none, a long one leaves less.
  assert.equal(tourBlockRoom(65_500), 0);
  assert.equal(tourBlockPreview(input(), 0), "");
  assert.ok(tourBlockRoom(65_000) < 600);
  const small = final(many, null, 500);
  assert.ok([...small].length <= 500 && small.includes("cut here"));
  assert.equal(tourBlock(many, tourBlockPreview(many, 0), null, 0).ok && final(many, null, 0), "");
  // The whole pull request stays under GitHub's bound.
  const body = "x".repeat(60_000);
  const room = tourBlockRoom(body.length);
  assert.ok([...withTourBlock(body, final(many, links(["src/a.ts"]), room)), "\n\n", ...AUTHOR_LINE].length <= 65_536);
});

test("a block that differs from the one that was shown is refused, a step not in the data cannot be added", () => {
  const shown = tourBlockPreview(input(), TOUR_BLOCK_MAX);
  assert.ok(tourBlock(input(), shown, null, TOUR_BLOCK_MAX).ok);
  const other = input({ steps: [{ title: "Read the parser", sensitivity: "low", files: ["src/a.ts", "docs/b.md"] }] });
  assert.equal(tourBlock(other, shown, null, TOUR_BLOCK_MAX).ok, false);
  assert.equal(tourBlock(input(), `${shown}\n- [x](https://evil.example)`, null, TOUR_BLOCK_MAX).ok, false);
});

test("a body that imitates the block or its heading gets no block treatment: the author line stays last and the rest is a body", () => {
  const fake = `${TOUR_HEADING}\n- **low** — [a](https://evil.example)`;
  const out = withTourBlock(fake, final(input(), links(["src/a.ts"])));
  assert.ok(out.startsWith(fake));
  // What withoutTourBlock cuts is only a comparison for an open pull request, never what is published.
  assert.equal(withoutTourBlock(`text\n\n${TOUR_HEADING}\n- x\n\n${AUTHOR_LINE}`), `text\n${AUTHOR_LINE}`.replace("\n", "\n\n"));
});
