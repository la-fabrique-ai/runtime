// The common menu (T-249): the corner pinned to its anchor follows the side the place is given from. The room the menu has is the window's, and Herdr keeps it inside: not measured here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { menuAnchor } from "../console/screen-next/state/menu-place.ts";

test("a menu placed from the right edge hangs by its right corner, any other by its left one", () => {
  assert.equal(menuAnchor({ top: 34, right: 0 }), "top_right");
  assert.equal(menuAnchor({ top: 50, left: 100 }), "top_left");
  assert.equal(menuAnchor({ top: 46 }), "top_left");
});
