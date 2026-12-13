export interface ApiResourcePath {
  path: string;
  load(): Promise<unknown>;
}

export interface ApiVersion {
  version: string;
  paths(): Promise<string[]>;
  resolve(path: string): Promise<unknown>;
}

function isResourcePath(path: string) {
  if (!path || path.endsWith(".json") || /[\s?#]/.test(path)) {
    return false;
  }

  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function assertVersions(versions: readonly ApiVersion[]) {
  const seen = new Set<string>();

  for (const { version } of versions) {
    if (!/^v[1-9][0-9]*$/.test(version)) {
      throw new Error(`Invalid API version: ${version}`);
    }

    if (seen.has(version)) {
      throw new Error(`Duplicate API version: ${version}`);
    }

    seen.add(version);
  }
}

export async function collectApiPaths(versions: readonly ApiVersion[]) {
  assertVersions(versions);

  const paths = (
    await Promise.all(
      versions.map(async (apiVersion) => {
        const entries = await apiVersion.paths();

        return entries.map((path) => `${apiVersion.version}/${path}`);
      }),
    )
  ).flat();

  const seen = new Set<string>();

  for (const path of paths) {
    if (!isResourcePath(path)) {
      throw new Error(`Invalid API resource path: ${path}`);
    }

    if (seen.has(path)) {
      throw new Error(`Duplicate API resource path: ${path}`);
    }

    seen.add(path);
  }

  return paths.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

export async function resolveApiPath(versions: readonly ApiVersion[], path: string) {
  assertVersions(versions);

  if (!isResourcePath(path)) {
    throw new Error(`Invalid API resource path: ${path}`);
  }

  const separator = path.indexOf("/");
  const versionName = path.slice(0, separator);

  if (separator <= 0) {
    throw new Error(`Invalid API resource path: ${path}`);
  }

  const version = versions.find((entry) => entry.version === versionName);

  if (!version) {
    throw new Error(`Unknown API version: ${versionName}`);
  }

  return version.resolve(path.slice(separator + 1));
}
