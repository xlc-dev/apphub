import assert from "node:assert/strict";
import { test } from "node:test";

import { validateRequestedSlugs } from "#scripts/generate-catalog";

test("accepts removal of a requested slug that has generated state", () => {
  validateRequestedSlugs(new Map([["kept", "org.example.Kept"]]), new Set(["removed"]), [
    "removed",
  ]);
});

test("rejects requested slugs without a manifest or generated state", () => {
  assert.throws(
    () => validateRequestedSlugs(new Map(), new Set(), ["missing"]),
    /Unknown application: missing/,
  );
});

test("rejects invalid and duplicate requested slugs", () => {
  assert.throws(
    () => validateRequestedSlugs(new Map(), new Set(), ["not_a_slug"]),
    /Invalid application slug: not_a_slug/,
  );
  assert.throws(
    () => validateRequestedSlugs(new Map(), new Set(), ["kept", "kept"]),
    /Application slugs must be unique/,
  );
});
