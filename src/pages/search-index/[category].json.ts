import type { APIRoute, GetStaticPaths } from "astro";

import { getSearchIndexManifest } from "#lib/search-index";
import { getCategories } from "@/lib/catalog-queries";

export const getStaticPaths = (async () =>
  (await getCategories()).map(({ id }) => ({
    params: { category: id },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ params }) =>
  Response.json(await getSearchIndexManifest(params.category), {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
