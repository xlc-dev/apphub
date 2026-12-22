import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { pathToFileURL } from "node:url";

import { cleanupGitHubMedia } from "#scripts/media/cleanup";

const originalFetch = globalThis.fetch;
const temporaryDirectories: string[] = [];

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

test("media cleanup deletes only unreferenced assets older than 24 hours", async () => {
  const directory = await mkdtemp(join(tmpdir(), "apphub-media-cleanup-"));
  temporaryDirectories.push(directory);
  const mapPath = pathToFileURL(`${directory}/media-map.json`);
  const now = Date.parse("2026-12-22T12:00:00.000Z");
  const old = new Date(now - 25 * 60 * 60 * 1000).toISOString();
  const recent = new Date(now - 60 * 60 * 1000).toISOString();
  const referencedHash = "a".repeat(64);
  const mappedHash = "b".repeat(64);
  const orphanHash = "c".repeat(64);
  const recentHash = "d".repeat(64);
  const referenced = `${referencedHash}.webp`;
  const mapped = `${mappedHash}.webp`;
  const orphan = `${orphanHash}.webp`;
  const recentOrphan = `${recentHash}.webp`;

  await writeFile(
    mapPath,
    `${JSON.stringify({
      version: 1,
      assets: {
        [referenced]: { tag: "media", sha256: referencedHash, size: 10 },
        [mapped]: { tag: "media-2", sha256: mappedHash, size: 20 },
      },
    })}\n`,
  );

  const deletedIds: number[] = [];

  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    const method = init?.method ?? "GET";

    if (url.endsWith("/releases?per_page=100&page=1")) {
      return Promise.resolve(
        Response.json([
          { id: 1, tag_name: "media", upload_url: "https://uploads.example/media{?name,label}" },
          {
            id: 2,
            tag_name: "media-2",
            upload_url: "https://uploads.example/media2{?name,label}",
          },
          { id: 3, tag_name: "v1.0.0", upload_url: "https://uploads.example/app{?name,label}" },
        ]),
      );
    }
    if (url.endsWith("/releases/1/assets?per_page=100&page=1")) {
      return Promise.resolve(
        Response.json([
          { id: 11, name: referenced, size: 10, created_at: old },
          { id: 12, name: orphan, size: 10, created_at: old },
          { id: 13, name: recentOrphan, size: 10, created_at: recent },
          { id: 14, name: mapped, size: 20, created_at: old },
        ]),
      );
    }
    if (url.endsWith("/releases/2/assets?per_page=100&page=1")) {
      return Promise.resolve(
        Response.json([
          { id: 21, name: mapped, size: 20, created_at: old },
          { id: 22, name: orphan, size: 20, created_at: old },
        ]),
      );
    }
    if (url.includes("/releases/3/assets")) {
      throw new Error("Cleanup must ignore non-media releases");
    }
    if (method === "DELETE" && url.includes("/releases/assets/")) {
      const id = Number(url.slice(url.lastIndexOf("/") + 1));
      assert.ok(Number.isInteger(id) && id > 0);
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test");
      deletedIds.push(id);
      return Promise.resolve(new Response(null, { status: 204 }));
    }

    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  assert.equal(
    await cleanupGitHubMedia(
      { apiUrl: "https://api.example", repository: "example/apphub", token: "test" },
      mapPath,
      now,
    ),
    3,
  );
  assert.deepEqual(
    deletedIds.sort((left, right) => left - right),
    [12, 14, 22],
  );
});
