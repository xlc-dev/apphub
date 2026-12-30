import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

import { apiVersions } from "#lib/api";
import { isSearchIndexManifest, searchIndexShardLimit } from "#lib/search/format";
import { readCatalogSnapshot } from "#pipeline/snapshot";
import { readApps } from "#pipeline/storage";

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

async function checkServedTufFiles(directory: string) {
  const expected = [...new Set(tufFiles)].sort();
  let served: string[];

  try {
    served = (await readdir(directory)).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`${directory}: signed catalog metadata is missing from the build`);
    }
    throw error;
  }

  if (expected.join("\n") !== served.join("\n")) {
    throw new Error(
      `${directory}: served ${served.join(", ")} but expected ${expected.join(", ")}`,
    );
  }

  for (const file of served) {
    JSON.parse(await readFile(`${directory}/${file}`, "utf8"));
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

  const root = "dist";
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
        throw new Error(`${manifestPath}: shard ${shardUrl} is outside the search index directory`);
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

interface ApiContract {
  version: string;
  jsonSchema: unknown;
  resource: { parse(value: unknown): unknown };
  appDetail: {
    parse(value: unknown): {
      app: {
        slug: string;
        status: string;
        latestRelease: { artifacts: Array<{ url: string; installable: boolean }> } | null;
      };
    };
  };
  metadata: {
    parse(value: unknown): {
      counts: { apps: number };
      freshness: { statuses: Record<string, number> };
    };
  };
  summaryPage: { parse(value: unknown): { pagination: { totalItems: number } } };
}

async function validateApiVersion(
  contract: ApiContract,
  snapshot: { revision: string; generatedAt: string },
) {
  const directory = `dist/api/${contract.version}`;
  const schemaPath = `${directory}/schema.json`;
  const paths = (await readdir(directory, { recursive: true }))
    .filter((path) => path.endsWith(".json"))
    .map((path) => `${directory}/${path}`)
    .filter((path) => path !== schemaPath)
    .filter((path) => !path.startsWith(`${directory}/tuf/`));
  const appPattern = new RegExp(`^${directory.replaceAll("/", "\\/")}\\/apps\\/[^/]+\\.json$`);

  await checkSize(schemaPath, limits.schema);
  assert.deepEqual(JSON.parse(await readFile(schemaPath, "utf8")), contract.jsonSchema);

  for (const path of paths) {
    const isApp = appPattern.test(path);
    const isMetadata = path.endsWith("/meta.json");
    let sizeLimit = limits.collection;

    if (isApp) {
      sizeLimit = limits.app;
    } else if (isMetadata) {
      sizeLimit = limits.metadata;
    }

    await checkSize(path, sizeLimit);
    const resource = contract.resource.parse(JSON.parse(await readFile(path, "utf8"))) as {
      revision: string;
      generatedAt: string;
    };

    if (isApp) {
      const { app } = contract.appDetail.parse(resource);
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

  const metadata = contract.metadata.parse(
    JSON.parse(await readFile(`${directory}/meta.json`, "utf8")),
  );
  const appPage = contract.summaryPage.parse(
    JSON.parse(await readFile(`${directory}/apps.json`, "utf8")),
  );
  const statusCount = Object.values(metadata.freshness.statuses).reduce(
    (total, count) => total + count,
    0,
  );

  if (
    metadata.counts.apps !== appPage.pagination.totalItems ||
    statusCount !== metadata.counts.apps
  ) {
    throw new Error(`${directory}: API app, pagination, and status counts do not match`);
  }

  return metadata;
}

const snapshot = await readCatalogSnapshot();
const apiContracts: ApiContract[] = apiVersions.map(({ contract }) => contract);

for (const contract of apiContracts) {
  await validateApiVersion(contract, snapshot);
}

const builtApiVersions = (await readdir("dist/api", { withFileTypes: true }))
  .filter((entry) => entry.isDirectory() && /^v[1-9][0-9]*$/.test(entry.name))
  .map((entry) => entry.name)
  .sort();
const validatedApiVersions = apiContracts.map(({ version }) => version).sort();

assert.deepEqual(
  builtApiVersions,
  validatedApiVersions,
  `Built API versions (${builtApiVersions.join(", ")}) do not match validated API versions (${validatedApiVersions.join(", ")})`,
);

await validateSearchIndexes((await readApps()).length);

const tufDirectories = [
  "dist/tuf",
  ...(builtApiVersions.includes("v1") ? ["dist/api/v1/tuf"] : []),
];

for (const directory of tufDirectories) {
  await checkServedTufFiles(directory);
}

const versions = apiContracts.map(({ version }) => version).join(", ");

console.log(
  `Validated API ${versions} schemas and data resources, search indexes, and ${tufFiles.length} signed TUF files in ${tufDirectories.length} TUF locations.`,
);
