import { type ApiVersion, collectApiPaths, resolveApiPath } from "#lib/api-paths";
import { apiV1 } from "#lib/api-v1";

const apiVersions: readonly ApiVersion[] = [apiV1];

export function apiStaticPaths() {
  return collectApiPaths(apiVersions);
}

export function resolveApiResource(path: string) {
  return resolveApiPath(apiVersions, path);
}
