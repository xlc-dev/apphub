import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { parseThemeMode, resolveTheme } from "#lib/theme";

test("parses stored theme modes", () => {
  assert.equal(parseThemeMode("light"), "light");
  assert.equal(parseThemeMode("dark"), "dark");
  assert.equal(parseThemeMode("system"), "system");
  assert.equal(parseThemeMode("invalid"), "system");
  assert.equal(parseThemeMode(null), "system");
});

test("resolves system and explicit themes", () => {
  assert.equal(resolveTheme("system", false), "light");
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
});

test("reapplies the stored theme after history and cross-tab changes", async () => {
  const layout = await readFile("src/layouts/BaseLayout.astro", "utf8");
  const select = await readFile("src/components/ThemeSelect.astro", "utf8");

  assert.match(layout, /meta\[name="color-scheme"\]/);
  assert.match(layout, /addEventListener\("pageshow"/);
  assert.match(layout, /addEventListener\("storage"/);
  assert.match(select, /meta\[name="color-scheme"\]/);
  assert.match(select, /addEventListener\("pageshow"/);
  assert.match(select, /addEventListener\("storage"/);
});
