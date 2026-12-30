import { readFile } from "node:fs/promises";

import { githubMediaMapSchema } from "#pipeline/github-publication";
import {
  type GitHubClientOptions,
  githubRequest,
  listMediaReleases,
  releaseAssets,
} from "#scripts/media/github";

const minimumMediaAssetAge = 24 * 60 * 60 * 1000;

export async function cleanupGitHubMedia(
  options: GitHubClientOptions,
  mapPath = new URL("../../.generated/media-map.json", import.meta.url),
  now = Date.now(),
) {
  const mapping = githubMediaMapSchema.parse(JSON.parse(await readFile(mapPath, "utf8")));
  let deleted = 0;

  for (const release of await listMediaReleases(options)) {
    for (const asset of await releaseAssets(options, release.id)) {
      const mapped = mapping.assets[asset.name];
      if (mapped?.tag === release.tag_name) {
        continue;
      }
      if (asset.id === undefined || asset.created_at === undefined) {
        throw new Error(`${release.tag_name}/${asset.name}: release asset metadata is incomplete`);
      }
      if (now - Date.parse(asset.created_at) < minimumMediaAssetAge) {
        continue;
      }

      await githubRequest(
        options,
        `/repos/${options.repository}/releases/assets/${asset.id}`,
        { method: "DELETE" },
        true,
      );
      deleted++;
    }
  }

  return deleted;
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.APPHUB_ASSET_REPOSITORY;

  if (!token) {
    throw new Error("GITHUB_TOKEN is required");
  }
  if (!repository) {
    throw new Error("APPHUB_ASSET_REPOSITORY is required");
  }

  const deleted = await cleanupGitHubMedia({
    apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com",
    repository,
    token,
  });

  console.log(`Deleted ${deleted} unreferenced media assets.`);
}

if (import.meta.main) {
  await main();
}
