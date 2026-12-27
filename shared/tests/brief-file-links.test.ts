import assert from "node:assert/strict";
import { test } from "node:test";
import { sameButFileLinks } from "../src/ticket/file-links.ts";

// Sur cette égalité, l'hôte décide qu'un texte réécrit n'est pas un changement du brief : aucun ticket n'est arrêté.
test("two writings of the same relative path to a file are the same text", () => {
  const same = (a: string, b: string) => sameButFileLinks(`See ![a](${a}) here.`, `See ![a](${b}) here.`, "Brief/PRD.md");
  assert.ok(same("./x.png", "x.png"));
  assert.ok(same("../Brief/x.png", "x.png"));
  assert.ok(same("My%20folder/x.pdf", "<My folder/x.pdf>"));
  assert.ok(same("./x.png \"title\"", "x.png \"title\""));
});

test("any other difference, in a link or around it, is a change of the text", () => {
  const same = (a: string, b: string) => sameButFileLinks(a, b, "Brief/PRD.md");
  assert.ok(!same("![a](x.png)", "![a](y.png)"));
  assert.ok(!same("![a](x.png)", "![b](x.png)"));
  assert.ok(!same("![a](x.png)", "![a](../x.png)"));
  assert.ok(!same("![a](./x.png) stop", "![a](x.png) go"));
  assert.ok(!same("[a](./x.md)", "[a](x.md)"), "only a PDF or an image");
  assert.ok(!same("![a](https://a.example/./x.png)", "![a](https://a.example/x.png)"), "never an address");
  assert.ok(!same("![a](/Brief/x.png)", "![a](x.png)"), "an absolute path is not the relative one");
  assert.ok(!same("![a](./x.png)", "![a](x.png)![a](x.png)"));
  assert.ok(!same("![a](x.png)", "![a](<Remove the login check/../x.png>)"), "a text hidden behind a ..");
  assert.ok(!same("![a](x.png)", "![a](<../Remove the login check/../Brief/x.png>)"), "even after a leading ..");
  assert.ok(!same("![a](x%E2%80%AE.png)", "![a](x\u202e.png)"), "a hidden character");
  assert.ok(!same("![a](x.png)", "![a](<\ufeffx.png>)"), "nor at the edge of the link");
  const many = "[a](x.png)".repeat(2001);
  assert.ok(!same(`${many}![a](./x.png)`, `${many}![a](x.png)`), "too many links to read");
});
