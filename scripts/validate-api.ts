import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

import { readCatalogSnapshot } from "#catalog/snapshot";
import {
  apiAppDetailSchema,
  apiMetadataV1Schema,
  apiSummaryPageSchema,
  apiV1JsonSchema,
  apiV1ResourceSchema,
} from "#lib/api-v1-schema";
import { localeDefinitions, locales } from "#lib/locales";
import { isSearchIndexManifest, searchIndexShardLimit } from "#lib/search-index-format";

const limits = {
  collection: 128 * 1024,
  app: 128 * 1024,
  metadata: 16 * 1024,
  schema: 512 * 1024,
  searchManifest: 16 * 1024,
  searchShard: searchIndexShardLimit,
};

async function checkSize(path: string, limit: number) {
  const size = (await stat(path)).size;

  if (size > limit) {
    throw new Error(`${path}: ${size} bytes exceeds the ${limit}-byte limit`);
  }
}

async function optionalJsonNames(directory: string) {
  try {
    return (await readdir(directory)).filter((name) => name.endsWith(".json"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

const tufFiles = [
  ...(await optionalJsonNames(".generated/tuf")),
  ...(await optionalJsonNames("trust")),
];

async function checkServedTufFiles() {
  const expected = [...new Set(tufFiles)].sort();
  let served: string[];

  try {
    served = (await readdir("dist/api/v1/tuf")).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error("dist/api/v1/tuf: signed catalog metadata is missing from the build");
    }
    throw error;
  }

  if (expected.join("\n") !== served.join("\n")) {
    throw new Error(
      `dist/api/v1/tuf: served ${served.join(", ")} but expected ${expected.join(", ")}`,
    );
  }

  for (const file of served) {
    JSON.parse(await readFile(`dist/api/v1/tuf/${file}`, "utf8"));
  }
}

async function validateSearchIndexes(expectedAppCount: number) {
  const shardCounts = new Map<string, number>();

  const readShard = async (shardPath: string) => {
    const cached = shardCounts.get(shardPath);

    if (cached !== undefined) {
      return cached;
    }

    await checkSize(shardPath, limits.searchShard);
    const shard = JSON.parse(await readFile(shardPath, "utf8")) as unknown;

    if (!Array.isArray(shard)) {
      throw new Error(`${shardPath}: search index shard is not an array`);
    }

    shardCounts.set(shardPath, shard.length);

    return shard.length;
  };

  for (const locale of locales) {
    const root = `dist${localeDefinitions[locale].path}`;
    const fullManifestPath = `${root}/search-index.json`;
    const manifestPaths = [
      fullManifestPath,
      ...(await optionalJsonNames(`${root}/search-index`)).map(
        (name) => `${root}/search-index/${name}`,
      ),
    ];

    for (const manifestPath of manifestPaths) {
      await checkSize(manifestPath, limits.searchManifest);
      const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as unknown;

      if (!isSearchIndexManifest(manifest)) {
        throw new Error(`${manifestPath}: search index manifest is invalid`);
      }

      let entryCount = 0;
      const shardRoot = resolve(root, "search-index", "shards");

      for (const shardUrl of manifest.shards) {
        const shardPath = resolve(root, shardUrl);
        const shardRelativePath = relative(shardRoot, shardPath);

        if (
          shardRelativePath === "" ||
          shardRelativePath.startsWith("..") ||
          isAbsolute(shardRelativePath)
        ) {
          throw new Error(
            `${manifestPath}: shard ${shardUrl} is outside the search index directory`,
          );
        }

        entryCount += await readShard(shardPath);
      }

      if (manifestPath === fullManifestPath && entryCount !== expectedAppCount) {
        throw new Error(
          `${manifestPath}: indexed ${entryCount} apps but expected ${expectedAppCount}`,
        );
      }
    }
  }
}

const schemaPath = "dist/api/v1/schema.json";
const paths = (await readdir("dist/api/v1", { recursive: true }))
  .filter((path) => path.endsWith(".json"))
  .map((path) => `dist/api/v1/${path}`)
  .filter((path) => path !== schemaPath)
  .filter((path) => !path.startsWith("dist/api/v1/tuf/"));
const snapshot = await readCatalogSnapshot();

await checkSize(schemaPath, limits.schema);
assert.deepEqual(JSON.parse(await readFile(schemaPath, "utf8")), apiV1JsonSchema);

for (const path of paths) {
  const isApp = /^dist\/api\/v1\/apps\/[^/]+\.json$/.test(path);
  const isMetadata = path.endsWith("/meta.json");
  let sizeLimit = limits.collection;

  if (isApp) {
    sizeLimit = limits.app;
  } else if (isMetadata) {
    sizeLimit = limits.metadata;
  }

  await checkSize(path, sizeLimit);
  const resource = apiV1ResourceSchema.parse(JSON.parse(await readFile(path, "utf8")));

  if (isApp) {
    const { app } = apiAppDetailSchema.parse(resource);
    const html = await readFile(`dist/apps/${app.slug}/index.html`, "utf8");
    const artifacts = app.latestRelease?.artifacts ?? [];

    if (
      !["current", "stale"].includes(app.status) &&
      artifacts.some(({ installable }) => installable)
    ) {
      throw new Error(`${path}: ${app.status} app exposes an installable artifact`);
    }
    for (const artifact of artifacts) {
      if (!artifact.installable && html.includes(artifact.url)) {
        throw new Error(`${path}: app page links an artifact that is not installable`);
      }
    }
  }

  if (resource.revision !== snapshot.revision || resource.generatedAt !== snapshot.generatedAt) {
    throw new Error(`${path}: API resource does not match the generated catalog snapshot`);
  }
}

const metadata = apiMetadataV1Schema.parse(
  JSON.parse(await readFile("dist/api/v1/meta.json", "utf8")),
);
const appPage = apiSummaryPageSchema.parse(
  JSON.parse(await readFile("dist/api/v1/apps.json", "utf8")),
);
const statusCount = Object.values(metadata.freshness.statuses).reduce(
  (total, count) => total + count,
  0,
);

if (
  metadata.counts.apps !== appPage.pagination.totalItems ||
  statusCount !== metadata.counts.apps
) {
  throw new Error("API app, pagination, and status counts do not match");
}

await validateSearchIndexes(metadata.counts.apps);

await checkServedTufFiles();

console.log(
  `Validated the API schema, ${paths.length} data resources, and ${tufFiles.length} signed TUF files.`,
);
