import type { APIRoute, GetStaticPaths } from "astro";

import { getLocale } from "#lib/i18n";
import { getSearchIndexManifest } from "#lib/search-index";
import { localePaths } from "#lib/static-pages";

export const getStaticPaths = (() => localePaths()) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ params }) =>
  Response.json(await getSearchIndexManifest(getLocale(params.locale)), {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
