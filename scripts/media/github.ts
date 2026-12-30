import { z } from "zod";

import { mediaTagSchema } from "#pipeline/github-publication";

export const releaseSchema = z.object({
  id: z.number().int().positive(),
  upload_url: z.string(),
});
export const listedReleaseSchema = releaseSchema.extend({
  tag_name: z.string(),
});
export const releaseAssetSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string(),
  size: z.number().int().nonnegative(),
  digest: z.string().nullable().optional(),
  created_at: z.iso.datetime().optional(),
});

export interface GitHubClientOptions {
  apiUrl: string;
  repository: string;
  token: string;
}

export function githubHeaders(token: string, contentType = "application/vnd.github+json") {
  return new Headers({
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "Content-Type": contentType,
    "X-GitHub-Api-Version": "2026-03-10",
  });
}

export async function githubRequest(
  options: GitHubClientOptions,
  path: string,
  init: RequestInit = {},
  missing = false,
) {
  const requestHeaders = githubHeaders(options.token);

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

export async function listMediaReleases(options: GitHubClientOptions) {
  const releases: Array<z.infer<typeof listedReleaseSchema>> = [];

  for (let page = 1; ; page++) {
    const batch = z
      .array(listedReleaseSchema)
      .parse(
        await githubRequest(
          options,
          `/repos/${options.repository}/releases?per_page=100&page=${page}`,
        ),
      );

    for (const item of batch) {
      if (mediaTagSchema.safeParse(item.tag_name).success) {
        releases.push(item);
      }
    }

    if (batch.length < 100) {
      return releases;
    }
  }
}

export async function releaseAssets(options: GitHubClientOptions, releaseId: number) {
  const assets: Array<z.infer<typeof releaseAssetSchema>> = [];

  for (let page = 1; ; page++) {
    const batch = z
      .array(releaseAssetSchema)
      .parse(
        await githubRequest(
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
