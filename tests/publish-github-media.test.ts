import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { pathToFileURL } from "node:url";

import { createGitHubPublication } from "#catalog/github-publication";
import { missingMediaAssets, pruneGitHubMedia, publishGitHubMedia } from "#scripts/media/publish";

const originalFetch = globalThis.fetch;
const temporaryDirectories: string[] = [];

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

test("media publication uploads only missing assets", () => {
  const planned = [
    { file: `${"a".repeat(64)}.webp`, sha256: "a".repeat(64), size: 10 },
    { file: `${"b".repeat(64)}.webp`, sha256: "b".repeat(64), size: 20 },
  ];

  assert.deepEqual(
    missingMediaAssets(planned, [
      { name: planned[0]!.file, size: 10, digest: `sha256:${"a".repeat(64)}` },
    ]),
    [planned[1]],
  );
});

test("media publication rejects an existing content-address collision", () => {
  const file = `${"a".repeat(64)}.webp`;

  assert.throws(
    () =>
      missingMediaAssets(
        [{ file, sha256: "a".repeat(64), size: 10 }],
        [{ name: file, size: 11, digest: `sha256:${"a".repeat(64)}` }],
      ),
    /different size/,
  );
});

test("media publication requires GitHub's matching content digest", () => {
  const sha256 = "a".repeat(64);
  const file = `${sha256}.webp`;

  assert.throws(
    () => missingMediaAssets([{ file, sha256, size: 10 }], [{ name: file, size: 10 }]),
    /no matching SHA-256 digest/,
  );
  assert.throws(
    () =>
      missingMediaAssets(
        [{ file, sha256, size: 10 }],
        [{ name: file, size: 10, digest: `sha256:${"b".repeat(64)}` }],
      ),
    /no matching SHA-256 digest/,
  );
});

test("a partial upload never publishes the media mapping", async () => {
  const directory = await mkdtemp(join(tmpdir(), "apphub-media-publication-"));
  temporaryDirectories.push(directory);
  const data = Buffer.from("media");
  const sha256 = createHash("sha256").update(data).digest("hex");
  const file = `${sha256}.webp`;
  const publication = createGitHubPublication(
    "example/apphub",
    { revision: "f".repeat(64), generatedAt: "2026-09-12T00:00:00.000Z" },
    [{ file, sha256, size: data.length }],
    [file],
  );
  const mapPath = pathToFileURL(`${directory}/media-map.json`);
  await writeFile(join(directory, file), data);

  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith("/immutable-releases")) {
      return Promise.resolve(Response.json({ enabled: true }));
    }
    if (url.includes("/releases/tags/")) {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    if (url.endsWith("/releases") && init?.method === "POST") {
      return Promise.resolve(
        Response.json({
          id: 1,
          upload_url: "https://uploads.example/assets{?name,label}",
          draft: true,
        }),
      );
    }
    if (url.includes("/releases/1/assets")) {
      return Promise.resolve(Response.json([]));
    }
    if (url.startsWith("https://uploads.example/")) {
      return Promise.resolve(new Response(null, { status: 500 }));
    }
    throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
  };

  await assert.rejects(
    publishGitHubMedia(
      publication,
      pathToFileURL(`${directory}/`),
      {
        apiUrl: "https://api.example",
        repository: "example/apphub",
        token: "test",
      },
      mapPath,
    ),
    /GitHub upload/,
  );
  await assert.rejects(readFile(mapPath), /ENOENT/);
});

test("media mapping is written only after the complete draft is published", async () => {
  const directory = await mkdtemp(join(tmpdir(), "apphub-media-publication-"));
  temporaryDirectories.push(directory);
  const data = Buffer.from("media");
  const sha256 = createHash("sha256").update(data).digest("hex");
  const file = `${sha256}.webp`;
  const publication = createGitHubPublication(
    "example/apphub",
    { revision: "f".repeat(64), generatedAt: "2026-09-12T00:00:00.000Z" },
    [{ file, sha256, size: data.length }],
    [file],
  );
  const mapPath = pathToFileURL(`${directory}/media-map.json`);
  await writeFile(join(directory, file), data);
  let uploaded = false;
  let published = false;

  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith("/immutable-releases")) {
      return Promise.resolve(Response.json({ enabled: true }));
    }
    if (url.includes("/releases/tags/")) {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    if (url.endsWith("/releases") && init?.method === "POST") {
      return Promise.resolve(
        Response.json({
          id: 1,
          upload_url: "https://uploads.example/assets{?name,label}",
          draft: true,
        }),
      );
    }
    if (url.includes("/releases/1/assets")) {
      return Promise.resolve(
        Response.json(
          uploaded ? [{ name: file, size: data.length, digest: `sha256:${sha256}` }] : [],
        ),
      );
    }
    if (url.startsWith("https://uploads.example/")) {
      uploaded = true;
      return Promise.resolve(new Response(null, { status: 201 }));
    }
    if (url.endsWith("/releases/1") && init?.method === "PATCH") {
      published = true;
      return Promise.resolve(Response.json({}));
    }
    throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
  };

  assert.equal(
    await publishGitHubMedia(
      publication,
      pathToFileURL(`${directory}/`),
      { apiUrl: "https://api.example", repository: "example/apphub", token: "test" },
      mapPath,
    ),
    1,
  );
  assert.equal(published, true);
  assert.deepEqual(JSON.parse(await readFile(mapPath, "utf8")), publication.mapping);
});

test("legacy media is downloaded and republished before its old release is pruned", async () => {
  const directory = await mkdtemp(join(tmpdir(), "apphub-media-publication-"));
  temporaryDirectories.push(directory);
  const data = Buffer.from("media");
  const sha256 = createHash("sha256").update(data).digest("hex");
  const file = `${sha256}.webp`;
  const oldMapping = {
    version: 1,
    assets: {
      [file]: { tag: "media-0002", sha256, size: data.length },
    },
  };
  const publication = createGitHubPublication(
    "example/apphub",
    { revision: "f".repeat(64), generatedAt: "2026-09-12T00:00:00.000Z" },
    [],
    [file],
    oldMapping,
  );
  const mapPath = pathToFileURL(`${directory}/media-map.json`);
  await writeFile(mapPath, `${JSON.stringify(oldMapping)}\n`);
  let uploaded = false;
  let published = false;
  let downloaded = false;

  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith("/immutable-releases")) {
      return Promise.resolve(Response.json({ enabled: true }));
    }
    if (url === `https://github.com/example/apphub/releases/download/media-0002/${file}`) {
      downloaded = true;
      return Promise.resolve(new Response(data));
    }
    if (url.includes("/releases/tags/")) {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    if (url.endsWith("/releases") && init?.method === "POST") {
      return Promise.resolve(
        Response.json({
          id: 1,
          upload_url: "https://uploads.example/assets{?name,label}",
          draft: true,
        }),
      );
    }
    if (url.includes("/releases/1/assets")) {
      return Promise.resolve(
        Response.json(
          uploaded ? [{ name: file, size: data.length, digest: `sha256:${sha256}` }] : [],
        ),
      );
    }
    if (url.startsWith("https://uploads.example/")) {
      uploaded = true;
      return Promise.resolve(new Response(null, { status: 201 }));
    }
    if (url.endsWith("/releases/1") && init?.method === "PATCH") {
      published = true;
      return Promise.resolve(Response.json({}));
    }
    throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
  };

  assert.equal(
    await publishGitHubMedia(
      publication,
      pathToFileURL(`${directory}/`),
      { apiUrl: "https://api.example", repository: "example/apphub", token: "test" },
      mapPath,
    ),
    1,
  );
  assert.equal(downloaded, true);
  assert.equal(uploaded, true);
  assert.equal(published, true);
  assert.equal(
    JSON.parse(await readFile(mapPath, "utf8")).assets[file].tag,
    publication.mapping.assets[file]?.tag,
  );
});

test("media pruning deletes only unreferenced media releases", async () => {
  const sha256 = "a".repeat(64);
  const file = `${sha256}.webp`;
  const activeTag = `media-${sha256}-${"1".repeat(16)}`;
  const oldCreatedAt = "2020-01-01T00:00:00.000Z";
  const deleted: number[] = [];

  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith("/releases?per_page=100&page=1")) {
      return Promise.resolve(
        Response.json([
          { id: 1, tag_name: activeTag, created_at: oldCreatedAt },
          { id: 2, tag_name: "media-0002", created_at: oldCreatedAt },
          { id: 3, tag_name: "v1.0.0", created_at: oldCreatedAt },
          { id: 4, tag_name: "media-0003", created_at: new Date().toISOString() },
        ]),
      );
    }
    if (url.endsWith("/releases/2") && init?.method === "DELETE") {
      deleted.push(2);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
  };

  assert.equal(
    await pruneGitHubMedia(
      {
        version: 1,
        assets: { [file]: { tag: activeTag, sha256, size: 10 } },
      },
      { apiUrl: "https://api.example", repository: "example/apphub", token: "test" },
    ),
    1,
  );
  assert.deepEqual(deleted, [2]);
});
