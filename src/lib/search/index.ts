import {
  type SearchIndexManifest,
  searchIndexShardUrl,
  splitSearchIndex,
} from "#lib/search/format";
import { type SearchIndexEntry, searchIndexEntry } from "#lib/search/query";
import { getApps } from "@/lib/catalog/loader";
import { getRepositoryStars } from "@/lib/catalog/repository-stars";

let entriesPromise: Promise<SearchIndexEntry[]> | undefined;
const shardsByIndex = new Map<string, Promise<SearchIndexEntry[][]>>();

async function buildEntries() {
  const collator = new Intl.Collator("en");
  const [apps, stars] = await Promise.all([getApps(), getRepositoryStars()]);

  return apps
    .map((app) => searchIndexEntry(app, stars[app.slug]))
    .sort(
      (left, right) =>
        collator.compare(left.name, right.name) || collator.compare(left.slug, right.slug),
    );
}

function getSearchIndexEntries() {
  entriesPromise ??= buildEntries();

  return entriesPromise;
}

export function getSearchIndexShards(category?: string) {
  const key = category ?? "";
  let shards = shardsByIndex.get(key);

  if (!shards) {
    shards = getSearchIndexEntries().then((entries) =>
      splitSearchIndex(
        category === undefined
          ? entries
          : entries.filter((entry) => entry.categories.includes(category)),
      ),
    );
    shardsByIndex.set(key, shards);
  }

  return shards;
}

export async function getSearchIndexManifest(category?: string): Promise<SearchIndexManifest> {
  const shards = await getSearchIndexShards(category);

  return {
    version: 1,
    shards: shards.map((_shard, index) => searchIndexShardUrl(category, index)),
  };
}
