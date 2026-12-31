import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { maximumFilesystemRules, sandboxV1Schema } from "#pipeline/sandbox-v1";

const base = {
  network: "none",
  display: "none",
  audio: "none",
  processes: "isolated",
  ipc: false,
  devices: [],
  sessionBus: { access: "none", rules: [] },
  systemBus: { access: "none", rules: [] },
};

function policy(filesystem: Array<{ location: string; access: string; [key: string]: unknown }>) {
  return { ...base, filesystem };
}

function accepts(location: string) {
  return sandboxV1Schema.safeParse(policy([{ location, access: "read-write" }])).success;
}

describe("sandbox v1 filesystem locations", () => {
  test("accepts normalized home-relative and absolute folder paths", () => {
    for (const location of ["~/Games", "/opt/data", "~/a/b", "/srv/app data"]) {
      assert.equal(accepts(location), true, location);
    }

    assert.equal(
      sandboxV1Schema.safeParse(policy([{ location: "~/Games", access: "read-only" }])).success,
      true,
    );
  });

  test("rejects ambiguous and escaping paths", () => {
    for (const location of [
      "~",
      "~user/Games",
      "Games",
      "./Games",
      "//opt/data",
      "/opt/../etc",
      "/opt/./data",
      "~/Games/",
      "/opt/",
      "/",
      "~/",
      "/opt//data",
      "/opt/\u0000data",
      `/${"a".repeat(4096)}`,
    ]) {
      assert.equal(accepts(location), false, location);
    }
  });

  test("rejects duplicate locations and unknown fields", () => {
    assert.equal(
      sandboxV1Schema.safeParse(
        policy([
          { location: "~/Games", access: "read-only" },
          { location: "~/Games", access: "read-write" },
        ]),
      ).success,
      false,
    );
    assert.equal(
      sandboxV1Schema.safeParse(
        policy([{ location: "~/Games", access: "read-write", path: "/tmp" }]),
      ).success,
      false,
    );
  });

  test("caps filesystem rules", () => {
    const rules = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        location: `~/folder-${index}`,
        access: "read-only",
      }));

    assert.equal(sandboxV1Schema.safeParse(policy(rules(maximumFilesystemRules))).success, true);
    assert.equal(
      sandboxV1Schema.safeParse(policy(rules(maximumFilesystemRules + 1))).success,
      false,
    );
  });
});
