import type { APIRoute, GetStaticPaths } from "astro";

import { getSearchIndexShards } from "#lib/search-index";
import { searchIndexScope } from "#lib/search-index-format";
import { getCategories } from "@/lib/catalog-queries";

interface ShardProps {
  [key: string]: unknown;
  category: string | null;
  shard: number;
}

export const getStaticPaths = (async () => {
  const categories = (await getCategories()).map(({ id }) => id);
  const paths: Array<{
    params: { scope: string; shard: string };
    props: ShardProps;
  }> = [];

  for (const category of [undefined, ...categories]) {
    const shards = await getSearchIndexShards(category);

    for (const [shard] of shards.entries()) {
      paths.push({
        params: {
          scope: searchIndexScope(category),
          shard: String(shard),
        },
        props: { category: category ?? null, shard },
      });
    }
  }

  return paths;
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const { category, shard } = props as ShardProps;
  const shards = await getSearchIndexShards(category ?? undefined);
  const entries = shards[shard];

  if (!entries) {
    throw new Error(`Missing search index shard ${shard}`);
  }

  return Response.json(entries, {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
};
