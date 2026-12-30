import type { SearchIndexEntry } from "#lib/search/query";

export const searchIndexShardLimit = 256 * 1024;

export interface SearchIndexManifest {
  version: 1;
  shards: string[];
}

const encoder = new TextEncoder();

function serializedSize(value: unknown) {
  return encoder.encode(JSON.stringify(value)).length;
}

export function searchIndexScope(category?: string) {
  return category ? `category-${category}` : "all";
}

export function searchIndexShardUrl(category: string | undefined, shard: number) {
  return `search-index/shards/${searchIndexScope(category)}/${shard}.json`;
}

export function isSearchIndexManifest(value: unknown): value is SearchIndexManifest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const manifest = value as Record<string, unknown>;

  return (
    manifest.version === 1 &&
    Array.isArray(manifest.shards) &&
    manifest.shards.length > 0 &&
    manifest.shards.every((shard) => typeof shard === "string" && shard.length > 0)
  );
}

export function splitSearchIndex(
  entries: SearchIndexEntry[],
  limit = searchIndexShardLimit,
): SearchIndexEntry[][] {
  if (entries.length === 0) {
    return [[]];
  }

  const shards: SearchIndexEntry[][] = [];
  let current: SearchIndexEntry[] = [];
  let size = 2;

  for (const entry of entries) {
    const entrySize = serializedSize(entry);

    if (entrySize + 2 > limit) {
      throw new Error(
        `Search index entry ${entry.slug} is ${entrySize} bytes and exceeds the ${limit}-byte shard limit`,
      );
    }

    const nextSize = current.length === 0 ? 2 + entrySize : size + 1 + entrySize;

    if (current.length > 0 && nextSize > limit) {
      shards.push(current);
      current = [entry];
      size = 2 + entrySize;
    } else {
      current.push(entry);
      size = nextSize;
    }
  }

  if (current.length > 0) {
    shards.push(current);
  }

  return shards;
}
