import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { z } from "zod";

import { writeJsonAtomic } from "#pipeline/files";
import { githubMediaMapSchema, githubPublicationSchema } from "#pipeline/github-publication";
import {
  type GitHubClientOptions,
  githubHeaders,
  githubRequest,
  listMediaReleases,
  type releaseAssetSchema,
  releaseAssets,
  releaseSchema,
} from "#scripts/media/github";

const maxMediaAssetsPerRelease = 1000;

interface MediaShard {
  release?: z.infer<typeof releaseSchema>;
  assets: Array<z.infer<typeof releaseAssetSchema>>;
  pending: number;
}

type PlannedAsset = z.infer<typeof githubPublicationSchema>["media"]["assets"][number];

async function release(options: GitHubClientOptions, tag: string) {
  const encodedTag = encodeURIComponent(tag);
  const existing = await githubRequest(
    options,
    `/repos/${options.repository}/releases/tags/${encodedTag}`,
    {},
    true,
  );

  if (existing) {
    return releaseSchema.parse(existing);
  }

  return releaseSchema.parse(
    await githubRequest(options, `/repos/${options.repository}/releases`, {
      method: "POST",
      body: JSON.stringify({
        tag_name: tag,
        name: tag,
        draft: false,
        prerelease: true,
      }),
    }),
  );
}

function checkExistingMediaAsset(
  asset: { file: string; sha256: string; size: number },
  current: { size: number; digest?: string | null | undefined },
) {
  if (current.size !== asset.size) {
    throw new Error(`${asset.file}: existing release asset has a different size`);
  }
  if (current.digest !== `sha256:${asset.sha256}`) {
    throw new Error(`${asset.file}: existing release asset has no matching SHA-256 digest`);
  }
}

export function missingMediaAssets<T extends { file: string; size: number; sha256: string }>(
  planned: T[],
  existing: Array<{ name: string; size: number; digest?: string | null | undefined }>,
) {
  const byName = new Map(existing.map((asset) => [asset.name, asset]));

  return planned.filter((asset) => {
    const current = byName.get(asset.file);

    if (!current) {
      return true;
    }

    checkExistingMediaAsset(asset, current);
    return false;
  });
}

function mediaShardNumber(tag: string) {
  return tag === "media" ? 1 : Number(tag.slice("media-".length));
}

function mediaShardTag(index: number) {
  return index === 1 ? "media" : `media-${index}`;
}

function orderedShards(shards: Map<string, MediaShard>) {
  return [...shards.entries()].sort(
    ([left], [right]) => mediaShardNumber(left) - mediaShardNumber(right),
  );
}

function shardFor(shards: Map<string, MediaShard>, tag: string) {
  let shard = shards.get(tag);
  if (!shard) {
    shard = { assets: [], pending: 0 };
    shards.set(tag, shard);
  }
  return shard;
}

function findPublishedShardTag(shards: Map<string, MediaShard>, asset: PlannedAsset) {
  let found: string | undefined;

  for (const [tag, shard] of orderedShards(shards)) {
    const current = shard.assets.find((entry) => entry.name === asset.file);
    if (!current) {
      continue;
    }

    checkExistingMediaAsset(asset, current);
    if (!found) {
      found = tag;
    }
  }

  return found;
}

function allocateShardTag(shards: Map<string, MediaShard>) {
  for (const [tag, shard] of orderedShards(shards)) {
    if (shard.assets.length + shard.pending < maxMediaAssetsPerRelease) {
      return tag;
    }
  }

  const highest = [...shards.keys()].reduce(
    (maximum, tag) => Math.max(maximum, mediaShardNumber(tag)),
    0,
  );
  const tag = mediaShardTag(highest === 0 ? 1 : highest + 1);
  shardFor(shards, tag);
  return tag;
}

async function ensureMediaRelease(
  options: GitHubClientOptions,
  shards: Map<string, MediaShard>,
  tag: string,
) {
  const shard = shardFor(shards, tag);
  if (shard.release) {
    return shard.release;
  }

  const created = await release(options, tag);
  shard.release = created;
  return created;
}

async function readMediaAsset(
  asset: { file: string; sha256: string; size: number },
  mediaDirectory: URL,
) {
  let data: Buffer;

  try {
    data = await readFile(new URL(asset.file, mediaDirectory));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    throw new Error(`${asset.file}: local media bytes are missing`);
  }

  if (
    data.byteLength !== asset.size ||
    createHash("sha256").update(data).digest("hex") !== asset.sha256
  ) {
    throw new Error(`${asset.file}: local media changed after planning`);
  }

  return data;
}

export async function publishGitHubMedia(
  publicationValue: unknown,
  mediaDirectory: URL,
  options: GitHubClientOptions,
  mapPath = new URL("../../.generated/media-map.json", import.meta.url),
) {
  const publication = githubPublicationSchema.parse(publicationValue);

  if (publication.repository !== options.repository) {
    throw new Error("publication repository does not match upload repository");
  }
  const assets = publication.media.assets;
  const shards = new Map<string, MediaShard>();

  for (const item of await listMediaReleases(options)) {
    shards.set(item.tag_name, {
      release: item,
      assets: await releaseAssets(options, item.id),
      pending: 0,
    });
  }

  for (const asset of assets) {
    if (asset.tag) {
      shardFor(shards, asset.tag);
    }
  }

  const assignedTags = new Map<string, string>();
  const uploads: Array<{ tag: string; asset: PlannedAsset }> = [];

  for (const asset of assets) {
    if (!asset.tag) {
      continue;
    }

    const shard = shardFor(shards, asset.tag);
    const existing = shard.assets.find((entry) => entry.name === asset.file);

    if (existing) {
      checkExistingMediaAsset(asset, existing);
      assignedTags.set(asset.file, asset.tag);
      continue;
    }

    if (shard.assets.length + shard.pending >= maxMediaAssetsPerRelease) {
      throw new Error(`${asset.tag}: release has no capacity for ${asset.file}`);
    }

    shard.pending++;
    uploads.push({ tag: asset.tag, asset });
    assignedTags.set(asset.file, asset.tag);
  }

  for (const asset of assets) {
    if (asset.tag) {
      continue;
    }

    const existingTag = findPublishedShardTag(shards, asset);
    if (existingTag) {
      assignedTags.set(asset.file, existingTag);
      continue;
    }

    const tag = allocateShardTag(shards);
    const shard = shardFor(shards, tag);
    shard.pending++;
    uploads.push({ tag, asset });
    assignedTags.set(asset.file, tag);
  }

  const plannedByTag = new Map<string, PlannedAsset[]>();
  const mappingAssets: Record<string, { tag: string; sha256: string; size: number }> = {};

  for (const asset of assets) {
    const tag = assignedTags.get(asset.file);
    if (!tag) {
      throw new Error(`${asset.file}: media publication did not assign a release tag`);
    }

    mappingAssets[asset.file] = { tag, sha256: asset.sha256, size: asset.size };
    const planned = plannedByTag.get(tag);
    if (planned) {
      planned.push(asset);
    } else {
      plannedByTag.set(tag, [asset]);
    }
  }

  const uploadsByTag = new Map<string, PlannedAsset[]>();

  for (const { tag, asset } of uploads) {
    const pending = uploadsByTag.get(tag);
    if (pending) {
      pending.push(asset);
    } else {
      uploadsByTag.set(tag, [asset]);
    }
  }

  let uploaded = 0;
  const touchedTags = new Set<string>();

  for (const [tag, pending] of uploadsByTag) {
    const target = await ensureMediaRelease(options, shards, tag);
    const uploadUrl = target.upload_url.replace("{?name,label}", "");

    for (const asset of pending) {
      const data = await readMediaAsset(asset, mediaDirectory);

      const response = await fetch(`${uploadUrl}?name=${encodeURIComponent(asset.file)}`, {
        method: "POST",
        headers: githubHeaders(options.token, "image/webp"),
        body: new Uint8Array(data),
      });

      if (!response.ok) {
        throw new Error(`GitHub upload ${tag}/${asset.file}: ${response.status}`);
      }

      uploaded++;
    }

    touchedTags.add(tag);
  }

  for (const tag of touchedTags) {
    const target = await ensureMediaRelease(options, shards, tag);
    const completed = await releaseAssets(options, target.id);
    const planned = plannedByTag.get(tag);
    if (!planned || missingMediaAssets(planned, completed).length) {
      throw new Error(`${tag}: release is incomplete or contains conflicting assets`);
    }
  }

  await writeJsonAtomic(mapPath, githubMediaMapSchema.parse({ version: 1, assets: mappingAssets }));

  return uploaded;
}

async function main() {
  const planPath = process.env.APPHUB_PUBLICATION_PLAN;
  const token = process.env.GITHUB_TOKEN;

  if (!planPath) {
    throw new Error("APPHUB_PUBLICATION_PLAN is required");
  }
  if (!token) {
    throw new Error("GITHUB_TOKEN is required");
  }

  const publication = githubPublicationSchema.parse(JSON.parse(await readFile(planPath, "utf8")));
  const uploaded = await publishGitHubMedia(
    publication,
    new URL("../../.generated/media/", import.meta.url),
    {
      apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com",
      repository: publication.repository,
      token,
    },
  );

  console.log(`Uploaded ${uploaded} new media assets.`);
}

if (import.meta.main) {
  await main();
}
