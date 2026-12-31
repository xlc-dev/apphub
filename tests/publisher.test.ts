import assert from "node:assert/strict";
import { test } from "node:test";

import type { CatalogApp } from "#lib/catalog/model";
import { publishedBy, releasePublisher } from "#lib/catalog/publisher";

type ReleaseSource = CatalogApp["provenance"]["releaseSource"];

function source(provider: ReleaseSource["provider"], sourceUrl: string): ReleaseSource {
  return { provider, configuredUrl: sourceUrl, sourceUrl };
}

function app(submittedBy?: NonNullable<CatalogApp["submittedBy"]>) {
  return {
    ...(submittedBy ? { submittedBy } : {}),
    provenance: { releaseSource: source("github", "https://github.com/owner/repo") },
  };
}

test("prefers the listing submitter over the release source owner", () => {
  assert.deepEqual(
    publishedBy(
      app({
        name: "example-contributor",
        url: "https://github.com/example-contributor",
      }),
    ),
    {
      name: "example-contributor",
      url: "https://github.com/example-contributor",
    },
  );
  assert.deepEqual(publishedBy(app({ name: "example-contributor" })), {
    name: "example-contributor",
  });
});

test("falls back to the release source owner without a submitter", () => {
  assert.deepEqual(publishedBy(app()), {
    name: "owner",
    url: "https://github.com/owner",
  });
});

test("resolves the owning account for forge releases", () => {
  assert.deepEqual(releasePublisher(source("github", "https://github.com/owner/repo")), {
    name: "owner",
    url: "https://github.com/owner",
  });
  assert.deepEqual(releasePublisher(source("codeberg", "https://codeberg.org/owner/repo")), {
    name: "owner",
    url: "https://codeberg.org/owner",
  });
});

test("keeps the full GitLab namespace", () => {
  assert.deepEqual(releasePublisher(source("gitlab", "https://gitlab.com/group/sub/project")), {
    name: "group/sub",
    url: "https://gitlab.com/group/sub",
  });
});

test("falls back to the feed host", () => {
  assert.deepEqual(releasePublisher(source("feed", "https://www.example.org/releases.xml")), {
    name: "example.org",
    url: "https://www.example.org/releases.xml",
  });
});

test("falls back to the host when the source has no owner path", () => {
  assert.deepEqual(releasePublisher(source("github", "https://github.com")), {
    name: "github.com",
    url: "https://github.com/",
  });
});
