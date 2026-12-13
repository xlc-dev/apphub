import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { type ApiVersion, collectApiPaths, resolveApiPath } from "#lib/api-paths";

function version(
  name: string,
  paths: string[],
  resolve: (path: string) => unknown = (path) => ({ path }),
): ApiVersion {
  return {
    version: name,
    paths: async () => paths,
    resolve: async (path) => resolve(path),
  };
}

describe("API version paths", () => {
  test("prefixes and sorts resource paths", async () => {
    const paths = await collectApiPaths([
      version("v2", ["apps"]),
      version("v1", ["apps/page/2", "apps"]),
    ]);

    assert.deepEqual(paths, ["v1/apps", "v1/apps/page/2", "v2/apps"]);
  });

  test("rejects invalid version names", async () => {
    for (const name of ["v0", "v01", "1", "v1.1", "V1", "v1/"]) {
      await assert.rejects(collectApiPaths([version(name, [])]), /Invalid API version/, name);
    }
  });

  test("rejects duplicate versions", async () => {
    await assert.rejects(
      collectApiPaths([version("v1", []), version("v1", [])]),
      /Duplicate API version/,
    );
  });

  test("rejects duplicate resource paths", async () => {
    await assert.rejects(
      collectApiPaths([version("v1", ["apps", "apps"])]),
      /Duplicate API resource path/,
    );
  });

  test("allows the same relative path in different versions", async () => {
    assert.deepEqual(await collectApiPaths([version("v1", ["apps"]), version("v2", ["apps"])]), [
      "v1/apps",
      "v2/apps",
    ]);
  });

  test("rejects non-relative and unnormalized paths", async () => {
    for (const path of [
      "",
      "/apps",
      "apps/",
      "apps//page",
      "apps/./page",
      "apps/../page",
      "apps.json",
      "apps?page=1",
      "apps#page",
    ]) {
      await assert.rejects(
        collectApiPaths([version("v1", [path])]),
        /Invalid API resource path/,
        path,
      );
    }
  });

  test("resolves only the requested version and path", async () => {
    const calls: string[] = [];
    const versions = [
      version("v1", ["apps"], (path) => {
        calls.push(`v1/${path}`);

        return { version: "v1", path };
      }),
      version("v2", ["apps"], (path) => {
        calls.push(`v2/${path}`);

        return { version: "v2", path };
      }),
    ];

    assert.deepEqual(await resolveApiPath(versions, "v2/apps"), {
      version: "v2",
      path: "apps",
    });
    assert.deepEqual(calls, ["v2/apps"]);
  });

  test("rejects unknown versions and malformed resolution paths", async () => {
    const versions = [version("v1", ["apps"])];

    await assert.rejects(resolveApiPath(versions, "v2/apps"), /Unknown API version/);
    await assert.rejects(resolveApiPath(versions, "apps"), /Invalid API resource path/);
    await assert.rejects(resolveApiPath(versions, "/v1/apps"), /Invalid API resource path/);
  });
});
