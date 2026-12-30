import type { APIRoute } from "astro";

import { getSearchIndexManifest } from "#lib/search/index";

export const GET: APIRoute = async () =>
  Response.json(await getSearchIndexManifest(), {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
