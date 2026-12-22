import { createHash, randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";

import { z } from "zod";

import { catalogSnapshotSchema } from "#catalog/snapshot";

const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const mediaFileSchema = z.string().regex(/^[a-f0-9]{64}\.webp$/);
export const mediaTagSchema = z
  .string()
  .regex(/^media-(?:[0-9]{4,}|[a-f0-9]{64}(?:-[a-f0-9]{16})?)$/);

const appMediaReferencesSchema = z.object({
  icon: z.object({ file: mediaFileSchema }),
  screenshots: z.array(z.object({ file: mediaFileSchema })).min(1),
});

const mappedAssetSchema = z
  .object({
    tag: mediaTagSchema,
    sha256: hashSchema,
    size: z.number().int().positive(),
  })
  .strict();

export const githubMediaMapSchema = z
  .object({
    version: z.literal(1),
    assets: z.record(mediaFileSchema, mappedAssetSchema),
  })
  .strict()
  .superRefine(({ assets }, context) => {
    for (const [file, asset] of Object.entries(assets)) {
      if (file !== `${asset.sha256}.webp`) {
        context.addIssue({
          code: "custom",
          message: `${file}: mapping key does not match SHA-256`,
        });
      }
    }
  });

const publicationAssetSchema = z
  .object({
    file: mediaFileSchema,
    sha256: hashSchema,
    size: z.number().int().positive(),
    url: z.url(),
  })
  .strict();

export const githubPublicationSchema = z
  .object({
    version: z.literal(1),
    repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
    revision: hashSchema,
    generatedAt: z.iso.datetime(),
    media: z.array(
      z
        .object({
          tag: mediaTagSchema,
          assets: z.array(publicationAssetSchema).length(1),
        })
        .strict(),
    ),
    mapping: githubMediaMapSchema,
  })
  .strict();

interface MediaAsset {
  file: string;
  sha256: string;
  size: number;
}

function releaseUrl(repository: string, tag: string, file: string) {
  return `https://github.com/${repository}/releases/download/${tag}/${file}`;
}

function mediaHash(file: string) {
  return file.slice(0, -".webp".length);
}

function isPerAssetMediaTag(file: string, tag: string) {
  return tag.startsWith(`media-${mediaHash(file)}-`);
}

function newMediaTag(sha256: string) {
  return `media-${sha256}-${randomBytes(8).toString("hex")}`;
}

export function createGitHubPublication(
  repository: string,
  snapshot: z.infer<typeof catalogSnapshotSchema>,
  assets: MediaAsset[],
  activeFiles: Iterable<string>,
  previousMap: unknown = { version: 1, assets: {} },
) {
  const mapping = githubMediaMapSchema.parse(previousMap);
  const localAssets = new Map<string, MediaAsset>();

  for (const asset of assets) {
    mediaFileSchema.parse(asset.file);
    hashSchema.parse(asset.sha256);
    if (asset.file !== `${asset.sha256}.webp`) {
      throw new Error(`${asset.file}: filename does not match its SHA-256`);
    }
    if (localAssets.has(asset.file)) {
      throw new Error(`${asset.file}: duplicate media asset`);
    }
    localAssets.set(asset.file, asset);
  }

  const active = new Set(activeFiles);
  for (const file of active) {
    mediaFileSchema.parse(file);
    if (!localAssets.has(file) && !mapping.assets[file]) {
      throw new Error(`${file}: active media has no published mapping or local bytes`);
    }
  }
  for (const file of localAssets.keys()) {
    if (!active.has(file)) {
      throw new Error(`${file}: local media is not referenced by any generated app`);
    }
  }

  const nextAssets: z.infer<typeof githubMediaMapSchema>["assets"] = {};
  const unpublished: MediaAsset[] = [];

  for (const file of [...active].sort((left, right) => left.localeCompare(right))) {
    const sha256 = mediaHash(file);
    const previous = mapping.assets[file];
    const local = localAssets.get(file);

    if (previous) {
      if (previous.sha256 !== sha256) {
        throw new Error(`${file}: published media mapping does not match its filename`);
      }
      if (local && (local.sha256 !== previous.sha256 || local.size !== previous.size)) {
        throw new Error(`${file}: published media mapping conflicts with local bytes`);
      }
    }

    if (previous && isPerAssetMediaTag(file, previous.tag)) {
      nextAssets[file] = previous;
      continue;
    }

    const source = local ?? (previous ? { file, sha256, size: previous.size } : undefined);
    if (!source) {
      throw new Error(`${file}: active media has no published mapping or local bytes`);
    }

    unpublished.push(source);
  }

  const media = unpublished.map((asset) => {
    const tag = newMediaTag(asset.sha256);
    nextAssets[asset.file] = { tag, sha256: asset.sha256, size: asset.size };

    return {
      tag,
      assets: [
        {
          ...asset,
          url: releaseUrl(repository, tag, asset.file),
        },
      ],
    };
  });

  return githubPublicationSchema.parse({
    version: 1,
    repository,
    revision: snapshot.revision,
    generatedAt: snapshot.generatedAt,
    media,
    mapping: { version: 1, assets: nextAssets },
  });
}

async function optionalJson(path: URL, fallback: unknown) {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return fallback;
    }
    throw error;
  }
}

async function readActiveMediaFiles(directory: URL) {
  const appsDirectory = new URL("apps/", directory);
  const active = new Set<string>();

  for (const entry of await readdir(appsDirectory, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }

    const media = appMediaReferencesSchema.parse(
      JSON.parse(await readFile(new URL(`${entry.name}/media.json`, appsDirectory), "utf8")),
    );

    active.add(media.icon.file);
    for (const screenshot of media.screenshots) {
      active.add(screenshot.file);
    }
  }

  return active;
}

export async function readGitHubPublication(
  repository: string,
  directory = new URL("../.generated/", import.meta.url),
) {
  const snapshot = catalogSnapshotSchema.parse(
    JSON.parse(await readFile(new URL("snapshot.json", directory), "utf8")),
  );
  const mediaDirectory = new URL("media/", directory);
  let mediaFiles: string[];
  try {
    mediaFiles = await readdir(mediaDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    mediaFiles = [];
  }
  const assets = await Promise.all(
    mediaFiles.map(async (file) => {
      mediaFileSchema.parse(file);
      const data = await readFile(new URL(file, mediaDirectory));
      return {
        file,
        sha256: createHash("sha256").update(data).digest("hex"),
        size: data.byteLength,
      };
    }),
  );
  const mapping = await optionalJson(new URL("media-map.json", directory), {
    version: 1,
    assets: {},
  });
  const activeFiles = await readActiveMediaFiles(directory);

  return createGitHubPublication(repository, snapshot, assets, activeFiles, mapping);
}
