import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { z } from "zod";

import {
  githubMediaMapSchema,
  githubPublicationSchema,
  isLegacyMediaTag,
} from "#catalog/github-publication";
import { writeJsonAtomic } from "#scripts/files";

const releaseSchema = z.object({
  id: z.number().int().positive(),
  upload_url: z.string(),
});
const listedReleaseSchema = z.object({
  id: z.number().int().positive(),
  tag_name: z.string(),
});
const listedTagSchema = z.object({
  name: z.string(),
});
const releaseAssetSchema = z.object({
  name: z.string(),
  size: z.number().int().nonnegative(),
  digest: z.string().nullable().optional(),
});

export interface GitHubClientOptions {
  apiUrl: string;
  repository: string;
  token: string;
}

function headers(token: string, contentType = "application/vnd.github+json") {
  return new Headers({
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "Content-Type": contentType,
    "X-GitHub-Api-Version": "2026-03-10",
  });
}

async function github(
  options: GitHubClientOptions,
  path: string,
  init: RequestInit = {},
  missing = false,
) {
  const requestHeaders = headers(options.token);

  for (const [name, value] of new Headers(init.headers)) {
    requestHeaders.set(name, value);
  }

  const response = await fetch(`${options.apiUrl}${path}`, {
    ...init,
    headers: requestHeaders,
  });

  if (missing && response.status === 404) {
    return;
  }
  if (!response.ok) {
    throw new Error(`GitHub API ${init.method ?? "GET"} ${path}: ${response.status}`);
  }

  if (response.status === 204) {
    return;
  }

  return (await response.json()) as unknown;
}

async function release(options: GitHubClientOptions, tag: string) {
  const encodedTag = encodeURIComponent(tag);
  const existing = await github(
    options,
    `/repos/${options.repository}/releases/tags/${encodedTag}`,
    {},
    true,
  );

  if (existing) {
    return releaseSchema.parse(existing);
  }

  return releaseSchema.parse(
    await github(options, `/repos/${options.repository}/releases`, {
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

async function releaseAssets(options: GitHubClientOptions, releaseId: number) {
  const assets: Array<z.infer<typeof releaseAssetSchema>> = [];

  for (let page = 1; ; page++) {
    const batch = z
      .array(releaseAssetSchema)
      .parse(
        await github(
          options,
          `/repos/${options.repository}/releases/${releaseId}/assets?per_page=100&page=${page}`,
        ),
      );
    assets.push(...batch);

    if (batch.length < 100) {
      return assets;
    }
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
    if (current.size !== asset.size) {
      throw new Error(`${asset.file}: existing release asset has a different size`);
    }
    if (current.digest !== `sha256:${asset.sha256}`) {
      throw new Error(`${asset.file}: existing release asset has no matching SHA-256 digest`);
    }

    return false;
  });
}

async function readExistingMediaMap(path: URL) {
  try {
    return githubMediaMapSchema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { version: 1 as const, assets: {} };
    }
    throw error;
  }
}

async function downloadPreviousMediaAsset(
  file: string,
  sha256: string,
  size: number,
  previousMap: z.infer<typeof githubMediaMapSchema>,
  repository: string,
) {
  const previous = previousMap.assets[file];

  if (!previous || previous.sha256 !== sha256 || previous.size !== size) {
    throw new Error(`${file}: missing local media bytes and previous release mapping`);
  }

  const response = await fetch(
    `https://github.com/${repository}/releases/download/${previous.tag}/${file}`,
    { signal: AbortSignal.timeout(60_000) },
  );

  if (!response.ok) {
    throw new Error(`${file}: previous media download failed with HTTP ${response.status}`);
  }

  const data = Buffer.from(await response.arrayBuffer());

  if (data.byteLength !== size || createHash("sha256").update(data).digest("hex") !== sha256) {
    throw new Error(`${file}: previous media does not match its mapping`);
  }

  return data;
}

async function readMediaAsset(
  asset: { file: string; sha256: string; size: number },
  mediaDirectory: URL,
  previousMap: z.infer<typeof githubMediaMapSchema>,
  repository: string,
) {
  let data: Buffer;

  try {
    data = await readFile(new URL(asset.file, mediaDirectory));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }

    return downloadPreviousMediaAsset(
      asset.file,
      asset.sha256,
      asset.size,
      previousMap,
      repository,
    );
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
  const previousMap = await readExistingMediaMap(mapPath);
  const { tag, assets } = publication.media;
  const target = await release(options, tag);
  const existing = await releaseAssets(options, target.id);
  const missing = missingMediaAssets(assets, existing);
  const uploadUrl = target.upload_url.replace("{?name,label}", "");
  let uploaded = 0;

  for (const asset of missing) {
    const data = await readMediaAsset(asset, mediaDirectory, previousMap, options.repository);

    const response = await fetch(`${uploadUrl}?name=${encodeURIComponent(asset.file)}`, {
      method: "POST",
      headers: headers(options.token, "image/webp"),
      body: new Uint8Array(data),
    });

    if (!response.ok) {
      throw new Error(`GitHub upload ${tag}/${asset.file}: ${response.status}`);
    }

    uploaded++;
  }

  const completed = await releaseAssets(options, target.id);
  if (missingMediaAssets(assets, completed).length) {
    throw new Error(`${tag}: release is incomplete or contains conflicting assets`);
  }

  await writeJsonAtomic(mapPath, publication.mapping);

  return uploaded;
}

export async function pruneGitHubMedia(options: GitHubClientOptions) {
  const releases: Array<z.infer<typeof listedReleaseSchema>> = [];

  for (let page = 1; ; page++) {
    const batch = z
      .array(listedReleaseSchema)
      .parse(
        await github(options, `/repos/${options.repository}/releases?per_page=100&page=${page}`),
      );
    releases.push(...batch);

    if (batch.length < 100) {
      break;
    }
  }

  for (const release of releases) {
    if (!isLegacyMediaTag(release.tag_name)) {
      continue;
    }

    await github(
      options,
      `/repos/${options.repository}/releases/${release.id}`,
      { method: "DELETE" },
      true,
    );
  }

  const tags: Array<z.infer<typeof listedTagSchema>> = [];

  for (let page = 1; ; page++) {
    const batch = z
      .array(listedTagSchema)
      .parse(await github(options, `/repos/${options.repository}/tags?per_page=100&page=${page}`));
    tags.push(...batch);

    if (batch.length < 100) {
      break;
    }
  }

  let deleted = 0;

  for (const { name } of tags) {
    if (!isLegacyMediaTag(name)) {
      continue;
    }

    await github(
      options,
      `/repos/${options.repository}/git/refs/tags/${encodeURIComponent(name)}`,
      {
        method: "DELETE",
      },
    );
    deleted++;
  }

  return deleted;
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
