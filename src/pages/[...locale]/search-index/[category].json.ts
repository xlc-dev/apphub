import type { APIRoute, GetStaticPaths } from "astro";

import { getLocale } from "#lib/i18n";
import { getSearchIndexManifest } from "#lib/search-index";
import { getCategories } from "@/lib/catalog-queries";
import { localePaths } from "@/lib/static-pages";

export const getStaticPaths = (async () =>
  localePaths(
    (await getCategories()).map(({ id }) => ({
      params: { category: id },
    })),
  )) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ params }) =>
  Response.json(await getSearchIndexManifest(getLocale(params.locale), params.category), {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
