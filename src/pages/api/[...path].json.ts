import type { APIRoute, GetStaticPaths } from "astro";

import { apiStaticPaths, resolveApiResource } from "@/lib/api";

export const prerender = true;

export const getStaticPaths = (async () =>
  (await apiStaticPaths()).map((path) => ({
    params: { path },
    props: { path },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) =>
  Response.json(await resolveApiResource(String(props.path)));
