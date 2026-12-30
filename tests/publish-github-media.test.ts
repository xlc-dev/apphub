import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { pathToFileURL } from "node:url";

import { createGitHubPublication } from "#pipeline/github-publication";
import { missingMediaAssets, publishGitHubMedia } from "#scripts/media/publish";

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
    if (url.endsWith("/releases?per_page=100&page=1")) {
      return Promise.resolve(Response.json([]));
    }
    if (url.includes("/releases/tags/")) {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    if (url.endsWith("/releases") && init?.method === "POST") {
      return Promise.resolve(
        Response.json({
          id: 1,
          upload_url: "https://uploads.example/assets{?name,label}",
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

test("media mapping is written only after all uploads complete", async () => {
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

  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith("/releases?per_page=100&page=1")) {
      return Promise.resolve(
        Response.json([
          {
            id: 1,
            tag_name: "media",
            upload_url: "https://uploads.example/assets{?name,label}",
          },
        ]),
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
  assert.deepEqual(JSON.parse(await readFile(mapPath, "utf8")), {
    version: 1,
    assets: {
      [file]: { tag: "media", sha256, size: data.length },
    },
  });
});

test("media publication requires local bytes for missing release assets", async () => {
  const directory = await mkdtemp(join(tmpdir(), "apphub-media-publication-"));
  temporaryDirectories.push(directory);
  const data = Buffer.from("media");
  const sha256 = createHash("sha256").update(data).digest("hex");
  const file = `${sha256}.webp`;
  const mapping = {
    version: 1,
    assets: {
      [file]: { tag: "media", sha256, size: data.length },
    },
  };
  const publication = createGitHubPublication(
    "example/apphub",
    { revision: "f".repeat(64), generatedAt: "2026-09-12T00:00:00.000Z" },
    [],
    [file],
    mapping,
  );
  const mapPath = pathToFileURL(`${directory}/media-map.json`);
  await writeFile(mapPath, `${JSON.stringify(mapping)}\n`);

  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith("/releases?per_page=100&page=1")) {
      return Promise.resolve(
        Response.json([
          {
            id: 1,
            tag_name: "media",
            upload_url: "https://uploads.example/assets{?name,label}",
          },
        ]),
      );
    }
    if (url.endsWith("/releases/1/assets?per_page=100&page=1")) {
      return Promise.resolve(Response.json([]));
    }
    throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
  };

  await assert.rejects(
    publishGitHubMedia(
      publication,
      pathToFileURL(`${directory}/`),
      { apiUrl: "https://api.example", repository: "example/apphub", token: "test" },
      mapPath,
    ),
    /local media bytes are missing/,
  );
  assert.deepEqual(JSON.parse(await readFile(mapPath, "utf8")), mapping);
});

test("media publication reuses an unmapped asset already present in a shard", async () => {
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

  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith("/releases?per_page=100&page=1")) {
      return Promise.resolve(
        Response.json([
          {
            id: 1,
            tag_name: "media-2",
            upload_url: "https://uploads.example/assets{?name,label}",
          },
        ]),
      );
    }
    if (url.includes("/releases/1/assets")) {
      return Promise.resolve(
        Response.json([{ name: file, size: data.length, digest: `sha256:${sha256}` }]),
      );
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
    0,
  );
  assert.deepEqual(JSON.parse(await readFile(mapPath, "utf8")), {
    version: 1,
    assets: {
      [file]: { tag: "media-2", sha256, size: data.length },
    },
  });
});

test("media publication creates the next shard when existing releases are full", async () => {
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
  const existing = Array.from({ length: 1000 }, (_, index) => {
    const digest = index.toString(16).padStart(64, "0");
    return { name: `${digest}.webp`, size: 1, digest: `sha256:${digest}` };
  });
  let createdTag: string | undefined;
  let uploaded = false;

  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith("/releases?per_page=100&page=1")) {
      return Promise.resolve(
        Response.json([
          {
            id: 1,
            tag_name: "media",
            upload_url: "https://uploads.example/media{?name,label}",
          },
        ]),
      );
    }
    if (url.includes("/releases/1/assets")) {
      const page = Number(new URL(url).searchParams.get("page") ?? "1");
      return Promise.resolve(Response.json(existing.slice((page - 1) * 100, page * 100)));
    }
    if (url.endsWith("/releases/tags/media-2")) {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    if (url.endsWith("/releases") && init?.method === "POST") {
      const body = init.body;
      if (typeof body !== "string") {
        throw new Error("Expected a string release request body");
      }
      createdTag = (JSON.parse(body) as { tag_name: string }).tag_name;
      return Promise.resolve(
        Response.json({
          id: 2,
          upload_url: "https://uploads.example/media2{?name,label}",
        }),
      );
    }
    if (url.includes("/releases/2/assets")) {
      return Promise.resolve(
        Response.json(
          uploaded ? [{ name: file, size: data.length, digest: `sha256:${sha256}` }] : [],
        ),
      );
    }
    if (url.startsWith("https://uploads.example/media2")) {
      uploaded = true;
      return Promise.resolve(new Response(null, { status: 201 }));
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
  assert.equal(uploaded, true);
  assert.equal(createdTag, "media-2");
  assert.deepEqual(JSON.parse(await readFile(mapPath, "utf8")), {
    version: 1,
    assets: {
      [file]: { tag: "media-2", sha256, size: data.length },
    },
  });
});
