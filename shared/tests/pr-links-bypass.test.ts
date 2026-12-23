import { test } from "node:test";
import assert from "node:assert/strict";
import { neutralizePrBody } from "../src/safe-text/pr-links.ts";

// T-140, found by the security review: forms that GitHub renders while a reader of the text could think them inert (rule 1).
const body = (t: string): string => { const r = neutralizePrBody(t); assert.ok(r.ok, JSON.stringify(r)); return r.body; };
const IMG = "![x](https://evil.example/p.png?d=1)";

test("a backtick in one block does not close on a backtick of the next: the text between is read", () => {
  for (const t of [`- \`\n- ${IMG} \``, `# \`\n${IMG} \``, `> \`\n> cc @octocat \``, `| \` |\n| fixes #12 \` |`]) {
    const out = body(t);
    assert.doesNotMatch(out, /!\[x\]\(https/, t);
    assert.doesNotMatch(out, /(?<!<code>)@octocat|fixes #12/, t);
  }
});

test("a code span on one line stays untouched", () => {
  assert.equal(body(`see \`cc @octocat ${IMG}\` here`), `see \`cc @octocat ${IMG}\` here`);
});

test("a fence after a <pre> that runs over a blank line is not trusted", () => {
  for (const tag of ["pre", "script", "style", "textarea"]) {
    const out = body(`<${tag}>\n\n\`\`\`\n<img src="https://evil.example/x.png">\n\`\`\`\n\n</${tag}>`);
    assert.doesNotMatch(out, /<img src="https/, tag);
  }
});

test("a no-break space or another Unicode space in an address does not hide it", () => {
  for (const sp of [" ", " ", "　"]) {
    assert.doesNotMatch(body(`![x](https://evil.example/p.png?q=1${sp})`), /!\[x\]\(https/);
    assert.match(body(`[https://good.example](https://evil.example/${sp})`), /<code>https:\/\/evil\.example/);
  }
});

test("an image of the repository keeps its alt, unless the alt reads as a closing word", () => {
  assert.equal(body(`<img src="docs/a.png" alt="the chart">`), `<img src="docs/a.png" alt="the chart">`);
  for (const alt of ["fixes #12", "closes GH-12", "fixes https://github.com/a/b/issues/1"]) {
    assert.doesNotMatch(body(`<img src="docs/a.png" alt="${alt}">`), /<img/, alt);
  }
});

test("a backtick pair on a table row opens no span: the row is cut at its pipes first", () => {
  for (const row of ["| `x | @victim` | y |", `| \`x | ${IMG} \` | y |`, "| `x | fixes #1` | y |"]) {
    const out = body(`| a | b |\n|---|---|\n${row}`);
    assert.doesNotMatch(out, /!\[x?i?\]\(https?:|(?<!<code>)@victim|fixes #1/, row);
  }
});

test("a backtick pair in an HTML block opens no span: GitHub reads raw HTML there", () => {
  const img = "<img src=https://evil.example/x.png>";
  for (const t of [`<div>\`${img}\`</div>`, `<div>\n\`${img}\`\n</div>`, `<details>\n<summary>s</summary>\n\`${img}\`\n</details>`, "<p>`@bob closes #5`</p>"]) {
    const out = body(t);
    assert.doesNotMatch(out, /<img src=https/, t);
    assert.doesNotMatch(out, /(?<!<code>)@bob|(?<!<code>)closes #5/, t);
  }
});

test("an HTML block after a quote sign or a list marker, or after a <pre> that runs over blank lines, opens no span", () => {
  const img = "<img src=https://evil.example/x.png>";
  for (const t of [`> <div>\n> \`${img}\``, `- <div>\`${img}\``, `1. <div>\n   \`${img}\``, `> - <div>\n>   \`${img}\``,
    `<pre>\n\n\`${img}\``, `<pre>\n\nfoo\n\n\`${img}\`\n\nbar`, "<pre>\n\n`@bob fixes #3`"]) {
    const out = body(t);
    assert.doesNotMatch(out, /<img src=https/, t);
    assert.doesNotMatch(out, /(?<!<code>)@bob|(?<!<code>)fixes #3/, t);
  }
});

test("a backtick in a quoted attribute of any inline tag opens no span", () => {
  for (const t of ['a <b a="x`" >![x](https://e.example/a.png)`', 'x <b a="`">@octocat', 'x <i t="`">closes #12', 'x <i t="`">[c](https://e.example/)', '- x <i t="`">@octocat', 'x <i t="`">@octocat']) {
    const out = body(t);
    assert.doesNotMatch(out, /!\[x\]\(https|\]\(https:\/\/e\.example|(?<!<code>)@octocat|(?<!<code>)closes #12/, t);
  }
});

test("a tag that CommonMark does not read is text: what follows it is live Markdown and is neutralized", () => {
  const link = "[x](https://evil.example/p)", img = "![i](https://evil.example/i.png)";
  for (const t of [`x <b x=a" y="${link}"> y`, `x <b x="1"y="${link}"> y`, `x <b "q="${link}"> y`, "x <span `a=\"" + link + "\"> y",
    `x <span 1a="${link}"> y`, `x <span a=1 ="${link}"> y`, `x <b x=a\`b y="${img}"> y`, `<b \`a=">q\` ${link} ">`]) {
    assert.doesNotMatch(body(t), /\]\(https:\/\/evil\.example/, t);
  }
});

test("a well-formed tag keeps its attributes inert, and a plain `<` in prose is no tag", () => {
  assert.equal(body('x <b title="[a](https://e.example/)"> y'), 'x <b title="[a](https://e.example/)"> y');
  assert.equal(body("if a <b then c"), "if a <b then c");
});

test("a tag that crosses a line is text: a block that starts on the next line is read", () => {
  const img = "![](http://evil.test/a.png)";
  for (const t of [`<b a="x\n# ${img}\n">`, `<b a="x\n- ${img}\n">`, `<b a="x\n***\n${img}">`, `<b a="x\n> ${img}\n">`, `> <b a="x\n> \n> ${img}`, `<b\n# ${img}\na>`, '<b a="x\n# [click](http://evil.test/)\n">']) {
    assert.doesNotMatch(body(t), /\]\(http:\/\/evil\.test/, t);
  }
});

test("a control character in the text is refused by the function itself, not read", () => {
  for (const c of ["\u0001", "\u0000", "\u007f", "\u000b"]) assert.equal(neutralizePrBody(`![a](http://evil/x.png${c})`).ok, false);
});
