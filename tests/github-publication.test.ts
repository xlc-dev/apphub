import assert from "node:assert/strict";
import { test } from "node:test";

import { createGitHubPublication } from "#catalog/github-publication";

const snapshot = {
  revision: "f".repeat(64),
  generatedAt: "2026-09-12T10:00:00.000Z",
};

function asset(hash: string) {
  return { file: `${hash}.webp`, sha256: hash, size: 100 };
}

test("GitHub publication uses one permanent media release", () => {
  const first = `00${"a".repeat(62)}`;
  const second = `ff${"b".repeat(62)}`;
  const publication = createGitHubPublication(
    "example/assets",
    snapshot,
    [asset(second), asset(first)],
    [`${first}.webp`, `${second}.webp`],
  );

  assert.equal(publication.media.tag, "media");
  assert.deepEqual(publication.media.assets, [
    {
      ...asset(first),
      url: `https://github.com/example/assets/releases/download/media/${first}.webp`,
    },
    {
      ...asset(second),
      url: `https://github.com/example/assets/releases/download/media/${second}.webp`,
    },
  ]);
  assert.deepEqual(publication.mapping, {
    version: 1,
    assets: {
      [`${first}.webp`]: { tag: "media", sha256: first, size: 100 },
      [`${second}.webp`]: { tag: "media", sha256: second, size: 100 },
    },
  });
});

test("GitHub publication keeps existing mappings on the permanent media release", () => {
  const hash = "a".repeat(64);
  const file = `${hash}.webp`;
  const publication = createGitHubPublication("example/assets", snapshot, [], [file], {
    version: 1,
    assets: { [file]: { tag: "media", sha256: hash, size: 100 } },
  });

  assert.deepEqual(publication.media.assets, [
    {
      file,
      sha256: hash,
      size: 100,
      url: `https://github.com/example/assets/releases/download/media/${file}`,
    },
  ]);
  assert.deepEqual(publication.mapping.assets[file], { tag: "media", sha256: hash, size: 100 });
});

test("GitHub publication migrates legacy mappings and drops inactive files", () => {
  const active = "a".repeat(64);
  const orphan = "b".repeat(64);
  const activeFile = `${active}.webp`;
  const orphanFile = `${orphan}.webp`;
  const publication = createGitHubPublication("example/assets", snapshot, [], [activeFile], {
    version: 1,
    assets: {
      [activeFile]: { tag: "media-0002", sha256: active, size: 100 },
      [orphanFile]: { tag: "media-0002", sha256: orphan, size: 200 },
    },
  });

  assert.equal(publication.media.tag, "media");
  assert.equal(publication.media.assets.length, 1);
  assert.equal(publication.media.assets[0]?.file, activeFile);
  assert.deepEqual(Object.keys(publication.mapping.assets), [activeFile]);
  assert.equal(publication.mapping.assets[activeFile]?.tag, "media");
});

test("GitHub publication rejects media identity conflicts and missing active bytes", () => {
  const hash = "a".repeat(64);
  const file = `${hash}.webp`;

  assert.throws(
    () =>
      createGitHubPublication(
        "example/assets",
        snapshot,
        [{ file, sha256: "b".repeat(64), size: 100 }],
        [file],
      ),
    /filename does not match/,
  );
  assert.throws(
    () => createGitHubPublication("example/assets", snapshot, [asset(hash), asset(hash)], [file]),
    /duplicate media asset/,
  );
  assert.throws(
    () => createGitHubPublication("example/assets", snapshot, [], [file]),
    /no published mapping or local bytes/,
  );
  assert.throws(
    () => createGitHubPublication("example/assets", snapshot, [asset(hash)], []),
    /not referenced by any generated app/,
  );
});
