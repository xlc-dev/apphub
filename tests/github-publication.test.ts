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

test("GitHub publication creates one immutable release per new media asset", () => {
  const first = `00${"a".repeat(62)}`;
  const second = `ff${"b".repeat(62)}`;
  const publication = createGitHubPublication(
    "example/assets",
    snapshot,
    [asset(second), asset(first)],
    [`${first}.webp`, `${second}.webp`],
  );

  assert.equal(publication.media.length, 2);

  for (const [index, hash] of [first, second].entries()) {
    const bucket = publication.media[index]!;
    const file = `${hash}.webp`;

    assert.match(bucket.tag, new RegExp(`^media-${hash}-[a-f0-9]{16}$`));
    assert.deepEqual(bucket.assets, [
      {
        file,
        sha256: hash,
        size: 100,
        url: `https://github.com/example/assets/releases/download/${bucket.tag}/${file}`,
      },
    ]);
    assert.equal(publication.mapping.assets[file]?.tag, bucket.tag);
  }
});

test("GitHub publication keeps existing per-asset media mappings", () => {
  const hash = "a".repeat(64);
  const file = `${hash}.webp`;
  const tag = `media-${hash}-${"1".repeat(16)}`;
  const publication = createGitHubPublication("example/assets", snapshot, [], [file], {
    version: 1,
    assets: { [file]: { tag, sha256: hash, size: 100 } },
  });

  assert.deepEqual(publication.media, []);
  assert.deepEqual(publication.mapping.assets[file], { tag, sha256: hash, size: 100 });
});

test("GitHub publication prunes unreferenced media and migrates legacy mappings", () => {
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

  assert.equal(publication.media.length, 1);
  assert.equal(publication.media[0]?.assets[0]?.file, activeFile);
  assert.match(publication.media[0]!.tag, new RegExp(`^media-${active}-[a-f0-9]{16}$`));
  assert.deepEqual(Object.keys(publication.mapping.assets), [activeFile]);
  assert.equal(publication.mapping.assets[activeFile]?.tag, publication.media[0]!.tag);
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
