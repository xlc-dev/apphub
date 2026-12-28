import type { APIRoute, GetStaticPaths } from "astro";

import { defaultLocale, locales, type Locale } from "#lib/locales";
import { getSearchIndexShards } from "#lib/search-index";
import { searchIndexScope } from "#lib/search-index-format";
import { getCategories } from "@/lib/catalog-queries";

interface ShardProps {
  [key: string]: unknown;
  locale: Locale;
  category: string | null;
  shard: number;
}

export const getStaticPaths = (async () => {
  const categories = (await getCategories()).map(({ id }) => id);
  const paths: Array<{
    params: { locale: string | undefined; scope: string; shard: string };
    props: ShardProps;
  }> = [];

  for (const locale of locales) {
    for (const category of [undefined, ...categories]) {
      const shards = await getSearchIndexShards(locale, category);

      for (const [shard] of shards.entries()) {
        paths.push({
          params: {
            locale: locale === defaultLocale ? undefined : locale,
            scope: searchIndexScope(category),
            shard: String(shard),
          },
          props: { locale, category: category ?? null, shard },
        });
      }
    }
  }

  return paths;
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const { locale, category, shard } = props as ShardProps;
  const shards = await getSearchIndexShards(locale, category ?? undefined);
  const entries = shards[shard];

  if (!entries) {
    throw new Error(`Missing search index shard ${shard}`);
  }

  return Response.json(entries, {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
};
