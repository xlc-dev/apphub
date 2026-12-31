import type { APIRoute, GetStaticPaths } from "astro";

import { listTufStaticFiles, readTufStaticFile } from "@/lib/site/tuf";

export const prerender = true;

export const getStaticPaths = (async () =>
  (await listTufStaticFiles()).map((file) => ({ params: { file } }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ params }) => {
  const file = params.file;
  const body = file ? await readTufStaticFile(file) : undefined;

  if (body === undefined) {
    return new Response(null, { status: 404 });
  }

  return new Response(body, {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
