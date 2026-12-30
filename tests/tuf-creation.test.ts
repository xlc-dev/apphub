import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("create-tuf-root refuses to overwrite existing trust metadata", async () => {
  const directory = await mkdtemp(join(tmpdir(), "apphub-create-root-"));

  try {
    const result = spawnSync(process.execPath, ["scripts/tuf/create-root.ts", directory], {
      encoding: "utf8",
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /trust metadata already exists/);
    assert.equal(existsSync(join(directory, "root.private.pem")), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
