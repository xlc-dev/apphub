import assert from "node:assert/strict";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";

import { resolvePrivateKeyDirectory } from "#scripts/tuf/key-directory";

describe("private key directories", () => {
  test("accepts relative paths resolved from the working directory", () => {
    assert.equal(
      resolvePrivateKeyDirectory("../apphub-test-keys"),
      resolve(process.cwd(), "../apphub-test-keys"),
    );
  });

  test("accepts absolute paths outside the repository", () => {
    const directory = resolve(process.cwd(), "../apphub-test-keys");

    assert.equal(resolvePrivateKeyDirectory(directory), directory);
  });

  test("expands home-relative paths", () => {
    assert.equal(
      resolvePrivateKeyDirectory("~/apphub-test-keys"),
      resolve(homedir(), "apphub-test-keys"),
    );
  });

  test("rejects paths that resolve inside the repository", () => {
    for (const directory of [
      "keys",
      resolve(process.cwd(), "keys"),
      resolve(process.cwd(), "scripts", "..", "keys"),
      resolve(process.cwd(), "..keys"),
      process.cwd(),
    ]) {
      assert.throws(
        () => resolvePrivateKeyDirectory(directory),
        /must be outside the repository/,
        directory,
      );
    }
  });

  test("rejects symlinked paths that resolve inside the repository", async () => {
    const directory = await mkdtemp(join(tmpdir(), "apphub-key-directory-"));

    try {
      const link = join(directory, "repository-link");
      await symlink(process.cwd(), link, "dir");

      assert.throws(
        () => resolvePrivateKeyDirectory(join(link, "private-keys")),
        /must be outside the repository/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
