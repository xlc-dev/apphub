import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  isDeadAppReason,
  isStaleRelease,
  releaseRepositoryKey,
  withCatalogAddedAt,
} from "#scripts/import-anylinux";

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

describe("AnyLinux dead application detection", () => {
  test("classifies definitive dead-source failures", () => {
    for (const reason of [
      "missing-release-repository",
      "archived-repository",
      "disabled-repository",
      "stale-repository",
      "no-stable-release",
      "stale-release",
    ]) {
      assert.equal(isDeadAppReason(reason), true);
    }
  });

  test("does not classify transient or malformed responses as dead", () => {
    for (const reason of [
      "repository-check-failed",
      "release-check-failed",
      "invalid-release",
      "no-live-icon",
    ]) {
      assert.equal(isDeadAppReason(reason), false);
    }
  });
});

describe("AnyLinux release eligibility", () => {
  test("marks releases older than 12 months stale", () => {
    const now = new Date("2026-12-22T00:00:00Z");

    assert.equal(isStaleRelease("2025-12-21T23:59:59Z", now), true);
    assert.equal(isStaleRelease("2025-12-22T00:00:00Z", now), false);
  });

  test("normalizes release repository identity for duplicate detection", () => {
    assert.equal(
      releaseRepositoryKey({ type: "github", repository: "Example-Owner/Example-App" }),
      "github:example-owner/example-app",
    );
    assert.equal(
      releaseRepositoryKey({ type: "gitlab", repository: "Owner/Group/App" }),
      "gitlab:owner/group/app",
    );
    assert.equal(
      releaseRepositoryKey({ type: "feed", url: "https://example.org/feed.json" }),
      "feed:https://example.org/feed.json",
    );
  });
});
