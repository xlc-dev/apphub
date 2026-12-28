import { localizeApp } from "#catalog/localization";
import type { Locale } from "#lib/locales";
import { type SearchIndexEntry, searchIndexEntry } from "#lib/search";
import {
  type SearchIndexManifest,
  searchIndexShardUrl,
  splitSearchIndex,
} from "#lib/search-index-format";
import { getApps } from "@/lib/catalog-loader";
import { getRepositoryStars } from "@/lib/repository-stars";

const entriesByLocale = new Map<Locale, Promise<SearchIndexEntry[]>>();
const shardsByIndex = new Map<string, Promise<SearchIndexEntry[][]>>();

async function buildEntries(locale: Locale) {
  const collator = new Intl.Collator(locale);
  const [apps, stars] = await Promise.all([getApps(), getRepositoryStars()]);

  return apps
    .map((app) => searchIndexEntry(localizeApp(app, locale), stars[app.slug]))
    .sort(
      (left, right) =>
        collator.compare(left.name, right.name) || collator.compare(left.slug, right.slug),
    );
}

function getSearchIndexEntries(locale: Locale) {
  let entries = entriesByLocale.get(locale);

  if (!entries) {
    entries = buildEntries(locale);
    entriesByLocale.set(locale, entries);
  }

  return entries;
}

export function getSearchIndexShards(locale: Locale, category?: string) {
  const key = `${locale}\0${category ?? ""}`;
  let shards = shardsByIndex.get(key);

  if (!shards) {
    shards = getSearchIndexEntries(locale).then((entries) =>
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

export async function getSearchIndexManifest(
  locale: Locale,
  category?: string,
): Promise<SearchIndexManifest> {
  const shards = await getSearchIndexShards(locale, category);

  return {
    version: 1,
    shards: shards.map((_shard, index) => searchIndexShardUrl(category, index)),
  };
}
