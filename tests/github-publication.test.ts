import assert from "node:assert/strict";
import { test } from "node:test";

import { createGitHubPublication } from "#pipeline/github-publication";

const snapshot = {
  revision: "f".repeat(64),
  generatedAt: "2026-09-12T10:00:00.000Z",
};

function asset(hash: string) {
  return { file: `${hash}.webp`, sha256: hash, size: 100 };
}

test("GitHub publication plans new media without a release tag", () => {
  const first = `00${"a".repeat(62)}`;
  const second = `ff${"b".repeat(62)}`;
  const publication = createGitHubPublication(
    "example/assets",
    snapshot,
    [asset(second), asset(first)],
    [`${first}.webp`, `${second}.webp`],
  );

  assert.deepEqual(publication.media.assets, [asset(first), asset(second)]);
});

test("GitHub publication preserves existing shard tags", () => {
  const hash = "a".repeat(64);
  const file = `${hash}.webp`;
  const publication = createGitHubPublication("example/assets", snapshot, [], [file], {
    version: 1,
    assets: { [file]: { tag: "media-2", sha256: hash, size: 100 } },
  });

  assert.deepEqual(publication.media.assets, [
    {
      file,
      sha256: hash,
      size: 100,
      tag: "media-2",
    },
  ]);
});

test("GitHub publication drops inactive mappings", () => {
  const active = "a".repeat(64);
  const orphan = "b".repeat(64);
  const activeFile = `${active}.webp`;
  const orphanFile = `${orphan}.webp`;
  const publication = createGitHubPublication("example/assets", snapshot, [], [activeFile], {
    version: 1,
    assets: {
      [activeFile]: { tag: "media", sha256: active, size: 100 },
      [orphanFile]: { tag: "media-2", sha256: orphan, size: 200 },
    },
  });

  assert.deepEqual(publication.media.assets, [
    {
      file: activeFile,
      sha256: active,
      size: 100,
      tag: "media",
    },
  ]);
});

test("GitHub publication rejects unsupported shard tags", () => {
  const hash = "a".repeat(64);
  const file = `${hash}.webp`;

  assert.throws(
    () =>
      createGitHubPublication("example/assets", snapshot, [], [file], {
        version: 1,
        assets: { [file]: { tag: "media-0002", sha256: hash, size: 100 } },
      }),
    /Invalid/,
  );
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
