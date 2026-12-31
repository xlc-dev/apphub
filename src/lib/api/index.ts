import { type ApiVersion, collectApiPaths, resolveApiPath } from "#lib/api/paths";
import { apiV1 } from "#lib/api/v1";
import { apiV2 } from "#lib/api/v2";

export const apiVersions = [apiV1, apiV2] as const satisfies readonly ApiVersion[];

export function apiStaticPaths() {
  return collectApiPaths(apiVersions);
}

export function resolveApiResource(path: string) {
  return resolveApiPath(apiVersions, path);
}
