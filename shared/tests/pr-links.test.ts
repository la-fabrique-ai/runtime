import { test } from "node:test";
import assert from "node:assert/strict";
import { neutralizePrBody } from "../src/safe-text/pr-links.ts";

// T-140, rule 1 (a text an agent wrote acts on GitHub without a click): one case per way in of each check,
// read on the result, not on the words of a message. `inert` is the text GitHub receives.
const inert = (body: string): string => {
  const r = neutralizePrBody(body);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.ok ? r.body : "";
};
// What still acts in a text, read the way a reader of the result would: outside `<code>`, a fenced block and
// a code span, no remote image, no mention, no closing word with its reference, no link whose text is not its address.
const live = (text: string): string => text
  .replace(/<code>[^<]*<\/code>/g, "").replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`]*`/g, "");
const ACTS = [/@[A-Za-z0-9]/, /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+(?:#\d|GH-\d|\S*\/\S*#\d)/i, /!\[[^\]]*\]\((?!docs\/)/, /<img\b[^>]*\bsrc=(?!["']?docs\/)/i, /\]\(\s*<?https?:/i, /<a\b/i, /^\s*\[[^\]]+\]:/m];
const acts = (text: string): boolean => ACTS.some((re) => re.test(live(text)));

test("a link shows its address in clear, in the three writings", () => {
  for (const body of [
    "see [the docs](https://evil.example/x?d=1) now",
    "see [the docs][r]\n\n[r]: https://evil.example/x?d=1 'hover'",
    "see [the docs][]\n\n[the docs]: https://evil.example/x?d=1",
    "see [the docs]\n\n[the docs]: <https://evil.example/x?d=1>",
    'see <a href="https://evil.example/x?d=1">the docs</a> now',
    "see <a href=https://evil.example/x?d=1>the docs</a> now",
  ]) {
    const out = inert(body);
    assert.equal(acts(out), false, out);
    assert.match(out, /evil\.example\/x\?d=1/, out);
  }
  assert.match(inert("[the docs](https://evil.example/x)"), /the docs \(<code>https:\/\/evil\.example\/x<\/code>\)/);
  // the address in a character reference is read as GitHub reads it
  assert.match(inert("[go](&#104;ttps://evil.example/x)"), /<code>https:\/\/evil\.example\/x<\/code>/);
  // a link whose text is its address stays; an address written bare or between angle brackets is already in clear
  assert.equal(inert("[https://a.example/x](https://a.example/x) <https://a.example/y> https://a.example/z"), "[https://a.example/x](https://a.example/x) <https://a.example/y> https://a.example/z");
  // a hover title hides a text: the link with a title is rewritten even when its text is its address
  assert.doesNotMatch(inert('[https://a.example/x](https://a.example/x "free money")'), /free money|\]\(/);
});

test("a definition is broken wherever it stands, so that no reference leads anywhere hidden", () => {
  for (const body of ["[a][x]\n\n> [x]: https://evil.example", "[a][x]\n\n- [x]: https://evil.example", "[a][x y]\n\n[x\ny]: https://evil.example"]) {
    assert.equal(acts(inert(body)), false, body);
  }
  assert.equal(inert("[^1]: a footnote"), "[^1]: a footnote");
});

test("only an image of the repository stays an image", () => {
  assert.equal(inert("![shot](docs/shot.png) ![up](../a/b.png#x) <img src=\"docs/shot.png\" alt=\"shot\">"), "![shot](docs/shot.png) ![up](../a/b.png#x) <img src=\"docs/shot.png\" alt=\"shot\">");
  for (const body of [
    "![r](https://evil.example/p.png?d=secret)",
    "![r](//evil.example/p.png)",
    "![r](/user/p.png)",
    "![r](docs/a.png?x=1)",
    "![r](&#104;ttps://evil.example/p.png)",
    "![r][x]\n\n[x]: docs/shot.png",
    '<img src="https://evil.example/p.png" alt="r">',
    "<img src=https://evil.example/p.png>",
    "<IMG SRC='https://evil.example/p.png'>",
    '<img src="docs/a.png" onerror="x">',
    '<img src="docs/a.png" alt="@bob">',
    '<picture><source srcset="https://evil.example/a.png 1x, docs/a.png 2x"><img src="docs/a.png"></picture>',
    '<video src="https://evil.example/v.mp4" poster="docs/a.png"></video>',
    '<video src="docs/v.mp4"></video>',
  ]) {
    const out = inert(body);
    assert.equal(acts(out), false, out);
    assert.doesNotMatch(live(out), /<(?:img|source|video)\b[^>]*https?:|!\[[^\]]*\]\((?!docs\/|\.\.\/)/i, out);
  }
  // the remote address stays readable
  assert.match(inert("![chart](https://evil.example/p.png)"), /chart \(<code>https:\/\/evil\.example\/p\.png<\/code>\)/);
});

test("a mention of a person or of a team does not notify", () => {
  const out = inert("ping @octo-cat and @acme/core-team, also @a@b, (@x), @x.");
  assert.equal(acts(out), false, out);
  assert.match(out, /<code>@octo-cat<\/code> and <code>@acme\/core-team<\/code>/);
  for (const body of ["\\@bob", "&#64;bob", "&#x40;bob", "&commat;bob", "@b&#111;b", "x &#0064;bob"]) assert.equal(acts(inert(body)), false, body);
  // not a mention: an address with a user in it
  assert.equal(inert("mail me at bob@example.com"), "mail me at bob@example.com");
});

test("a closing word does not close, in each form it is written", () => {
  for (const word of ["close", "closes", "closed", "fix", "fixes", "fixed", "resolve", "resolves", "resolved", "Closes:", "FIXES"]) {
    for (const ref of ["#12", "owner/repo#12", "GH-12", "https://github.com/owner/repo/issues/12", "github.com/owner/repo/pull/12"]) {
      const out = inert(`${word} ${ref} and more`);
      assert.equal(acts(out), false, out);
      assert.match(out, /<code>[^<]*12<\/code>/, out);
    }
  }
  // a link that would put the keyword and the reference side by side is caught too
  assert.equal(acts(inert("fixes [#12](https://github.com/o/r/issues/12)")), false);
  // a word that only ends in a keyword, or has no reference, is plain text
  assert.equal(inert("the prefix #4 and we fix it"), "the prefix #4 and we fix it");
});

test("a fenced block and a code span are left as they are", () => {
  const code = "`@bob closes #1 [a](https://x.example)` and ``a ` @bob``\n\n```sh\n@bob [a](https://x.example) closes #1 ![i](https://x.example/i.png)\n[r]: https://x.example\n```\n\n~~~\n<img src=\"https://x.example/i.png\">\n~~~\n";
  assert.equal(inert(code), code);
  // an unclosed fence runs to the end of the text; an unmatched backtick protects nothing
  assert.equal(inert("```\n@bob"), "```\n@bob");
  assert.equal(acts(inert("`@bob")), false);
  assert.equal(acts(inert("a ` b\n\n@bob `")), false);
  // a fence that is not at the start of a line is not trusted: what GitHub could act on never stays
  assert.equal(acts(inert("> ```\n\n@bob")), false);
  assert.equal(acts(inert("- a\n  ```\n@bob\n  ```")), false);
  // a fence we could not read with certainty ends the trust in the ones after it, and so does an HTML block
  for (const body of [" ```\nfoo\n```\n@bob\n```", "  ~~~\nx\n~~~\n![a](http://e/a.png)\n~~~", "<div>\n```\n@bob\n```\n</div>", "1. a\n   ```\n   x\n```\n@bob\n```"]) {
    assert.equal(acts(inert(body)), false, body);
  }
  // an escape is honoured: an escaped bracket is no link
  assert.equal(inert("\\[a](https://x.example)"), "\\[a](https://x.example)");
});

test("a comment hides nothing: it is shown as text", () => {
  const out = inert("a <!-- [x](https://evil.example) @bob --> b\n\n<?php x ?>\n\n<!DOCTYPE x>");
  assert.doesNotMatch(out, /<[!?]/);
  assert.equal(acts(out), false);
});

test("the text a person reads stays: ordinary prose, lists, tables and code are unchanged", () => {
  const plain = "## Needs your attention\n\n- touched `host/src/container-api/missions.ts`\n- see docs/executors.md and #12 (not a closing word)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst a = [1, 2][0];\n```\n\nSee https://example.org/a and <https://example.org/b>.";
  assert.equal(inert(plain), plain);
});

test("the function is idempotent: applied to its result it changes nothing", () => {
  const samples = [
    "see [a](https://x.example) and ![b](https://x.example/b.png) and [c][r]\n\n[r]: https://y.example",
    "@a@a@a @org/team closes #1, fixes [#2](https://github.com/o/r/issues/2)",
    '<a href="https://x.example"><img src="https://x.example/i.png" alt="@bob"></a> <!-- c -->',
    "[![a](docs/a.png)](https://evil.example) `code @x` \\@y &#64;z",
    "> [x]: https://evil.example\n> quote @bob\n\n1. item [a](https://x.example/a_b*c)\n   ```\n   @in\n   ```",
    "[a](<https://x.example/a b>) [b](https://x.example/(c) 'title') [c](https://x.example/`d`)",
  ];
  // and a seeded random mix of the pieces that matter
  const pieces = ["[", "]", "(", ")", "![", "<", ">", "@bob", "&#64;", "`", "``", "\\", "closes ", "#1", " ", "\n", "\n\n", "```\n", "https://x.example/", "<a href=\"", "\">", "</a>", "<img src=\"", "docs/a.png", "[r]: ", "<code>", "</code>", "fix", "&", "<!--", "-->", "'", "\""];
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 400; i++) samples.push(Array.from({ length: 5 + Math.floor(rnd() * 40) }, () => pieces[Math.floor(rnd() * pieces.length)]).join(""));
  for (const [k, s] of samples.entries()) {
    const once = neutralizePrBody(s);
    if (!once.ok) continue;
    assert.deepEqual(neutralizePrBody(once.body), once, JSON.stringify(s));
    if (k < 6) assert.equal(acts(once.body), false, once.body);
  }
});

// Spec T-140 (security): a text of an agent, up to the bound of GitHub, must not make a check last. Each
// of these is a text that makes a careless expression backtrack, or a reader look ahead from every character.
test("a long and hostile text is read in bounded time", () => {
  const N = 65_000;
  const hostile: Record<string, string> = {
    openers: "[".repeat(N), pairs: "](".repeat(N / 2), openLinks: "[a](".repeat(N / 4), parens: "[a]" + "(".repeat(N),
    angle: "[a](<".repeat(N / 5), titles: '[a](b "'.repeat(N / 7), tags: "<a ".repeat(N / 3), images: '<img src="'.repeat(N / 10),
    ticks: "`".repeat(N), runs: Array.from({ length: 360 }, (_, k) => "`".repeat(k + 1) + "x ").join("").slice(0, N),
    mentions: "@a".repeat(N / 2), keywords: "fix ".repeat(N / 4), longRef: "fix " + "a".repeat(N - 4), comments: "<!--".repeat(N / 4),
    entities: "&a".repeat(N / 2), definitions: "[a]: x\n".repeat(N / 7), labels: "[a\n".repeat(N / 3), fences: "```\n".repeat(N / 4), codes: "<code>".repeat(N / 6),
  };
  for (const [name, text] of Object.entries(hostile)) {
    const t0 = performance.now();
    neutralizePrBody(text.slice(0, N));
    assert.ok(performance.now() - t0 < 1500, `${name}: ${performance.now() - t0} ms`);
  }
});

test("an address, a title or a tag too long to read is refused, not skipped", () => {
  const r = neutralizePrBody(`[a](https://x.example/${"a".repeat(3000)})`);
  assert.equal(r.ok, false);
  assert.equal(neutralizePrBody(`[a](https://x.example/${"a".repeat(1500)})`).ok, true);
});
