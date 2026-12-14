import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { withCatalogAddedAt } from "#scripts/import-anylinux";

const reviewed = { name: "Example", addedAt: "2026-09-16" };

describe("AnyLinux import addition date", () => {
  test("dates a new listing with the import date rather than the reviewed date", () => {
    assert.equal(withCatalogAddedAt(reviewed, undefined, "2026-12-13").addedAt, "2026-12-13");
  });

  test("keeps the addition date of an existing listing when it is updated", () => {
    const existing = { name: "Example", addedAt: "2026-12-13" };
    const updated = { name: "Example Renamed", addedAt: "2026-01-05" };

    assert.deepEqual(withCatalogAddedAt(updated, existing, "2027-01-01"), {
      name: "Example Renamed",
      addedAt: "2026-12-13",
    });
  });
});
