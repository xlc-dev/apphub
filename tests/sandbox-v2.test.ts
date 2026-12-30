import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  type SandboxPolicy,
  manifestSandboxSchema,
  projectSandboxV1,
  publishedSandbox,
  sandboxPolicySchema,
  sandboxSummary,
} from "#pipeline/sandbox";
import { summarizeSandboxPolicy } from "#pipeline/sandbox-common";
import { maximumDeviceRules, maximumFilesystemRules, sandboxV2Schema } from "#pipeline/sandbox-v2";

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
  return sandboxV2Schema.safeParse(policy([{ location, access: "read-write" }])).success;
}

describe("sandbox v2 filesystem locations", () => {
  test("accepts normalized home-relative and absolute folder paths", () => {
    for (const location of ["~/Games", "/opt/data", "~/a/b", "/srv/app data"]) {
      assert.equal(accepts(location), true, location);
    }

    assert.equal(
      sandboxV2Schema.safeParse(policy([{ location: "~/Games", access: "read-only" }])).success,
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
      sandboxV2Schema.safeParse(
        policy([
          { location: "~/Games", access: "read-only" },
          { location: "~/Games", access: "read-write" },
        ]),
      ).success,
      false,
    );
    assert.equal(
      sandboxV2Schema.safeParse(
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

    assert.equal(sandboxV2Schema.safeParse(policy(rules(maximumFilesystemRules))).success, true);
    assert.equal(
      sandboxV2Schema.safeParse(policy(rules(maximumFilesystemRules + 1))).success,
      false,
    );
  });

  test("restricts reserved host filesystems", () => {
    for (const location of ["/dev", "/dev/uinput", "/proc", "/proc/self"]) {
      for (const access of ["read-only", "read-write"]) {
        assert.equal(
          sandboxV2Schema.safeParse(policy([{ location, access }])).success,
          false,
          `${location} ${access}`,
        );
      }
    }

    for (const location of ["/sys", "/sys/class/hwmon"]) {
      assert.equal(
        sandboxV2Schema.safeParse(policy([{ location, access: "read-only" }])).success,
        true,
        location,
      );
      assert.equal(
        sandboxV2Schema.safeParse(policy([{ location, access: "read-write" }])).success,
        false,
        location,
      );
    }
  });
});

describe("sandbox v2 devices", () => {
  const devices = [
    "gpu",
    "input",
    "hidraw",
    "uinput",
    "camera",
    "usb",
    "serial",
    "optical",
    "fuse",
    "kvm",
  ];

  test("accepts every device category once", () => {
    assert.equal(sandboxV2Schema.safeParse({ ...base, filesystem: [], devices }).success, true);
  });

  test("accepts scoped USB device rules and reports their category", () => {
    const scoped = [
      { category: "hidraw", vendorId: "1532" },
      { category: "hidraw", vendorId: "046d", productId: "c52b" },
      { category: "input", vendorId: "1532", productId: "00e8" },
    ];

    const parsed = sandboxV2Schema.parse({ ...base, filesystem: [], devices: scoped });

    assert.deepEqual(
      parsed.devices.map((device) => (typeof device === "string" ? device : device.category)),
      ["hidraw", "hidraw", "input"],
    );
  });

  test("rejects duplicate, conflicting, and unknown device rules", () => {
    const invalidDevices = [
      ["gpu", "gpu"],
      ["hidraw", { category: "hidraw", vendorId: "1532" }],
      [
        { category: "hidraw", vendorId: "1532" },
        { category: "hidraw", vendorId: "1532" },
      ],
      [
        { category: "hidraw", vendorId: "1532" },
        { category: "hidraw", vendorId: "1532", productId: "00e8" },
      ],
      ["unknown"],
      [{ category: "uinput", vendorId: "1532" }],
      [{ category: "hidraw", vendorId: "1532", productId: "xyz" }],
    ];

    for (const devices of invalidDevices) {
      assert.equal(sandboxV2Schema.safeParse({ ...base, filesystem: [], devices }).success, false);
    }
  });

  test("caps device rules", () => {
    const devices = Array.from({ length: maximumDeviceRules }, (_, index) => ({
      category: "hidraw",
      vendorId: "1532",
      productId: index.toString(16).padStart(4, "0"),
    }));

    assert.equal(sandboxV2Schema.safeParse({ ...base, filesystem: [], devices }).success, true);
    assert.equal(
      sandboxV2Schema.safeParse({
        ...base,
        filesystem: [],
        devices: [...devices, { category: "hidraw", vendorId: "1532", productId: "ffff" }],
      }).success,
      false,
    );
  });
});

describe("versioned sandbox declarations", () => {
  const source = { ...base, filesystem: [] };

  test("treats an unversioned source policy as v1", () => {
    const policy = manifestSandboxSchema.parse(source);

    assert.equal(policy.version, 1);
    assert.equal("version" in sandboxPolicySchema.parse(policy), true);
    assert.deepEqual(projectSandboxV1(policy), source);
  });

  test("accepts an explicit version 1 source policy", () => {
    const policy = manifestSandboxSchema.parse({ ...source, version: 1 });

    assert.equal(policy.version, 1);
    assert.deepEqual(projectSandboxV1(policy), source);
  });

  test("requires version 2 for new permission features", () => {
    const v2 = {
      ...source,
      version: 2,
      devices: [{ category: "hidraw", vendorId: "1532" }],
    };

    assert.equal(manifestSandboxSchema.safeParse(v2).success, true);
    assert.equal(
      manifestSandboxSchema.safeParse({
        ...v2,
        version: undefined,
      }).success,
      false,
    );
    assert.equal(
      manifestSandboxSchema.safeParse({
        ...source,
        version: 1,
        devices: [{ category: "hidraw", vendorId: "1532" }],
      }).success,
      false,
    );
  });

  test("publishes a version envelope and cannot project v2 into v1", () => {
    const policy = manifestSandboxSchema.parse({
      ...source,
      version: 2,
      devices: [{ category: "hidraw", vendorId: "1532" }],
    });

    assert.deepEqual(publishedSandbox(policy), {
      version: 2,
      policy: {
        ...source,
        devices: [{ category: "hidraw", vendorId: "1532" }],
      },
    });
    assert.equal(projectSandboxV1(policy), undefined);
  });

  test("summarizes new top-level fields without summary changes", () => {
    const summary = summarizeSandboxPolicy(3, {
      ...sandboxV2Schema.parse(source),
      version: 3,
      bluetooth: "full",
      notifications: false,
      location: "denied",
      features: ["gps", "nfc"],
      camera: { access: "full" },
    });

    assert.equal(summary.supported, true);
    if (summary.supported) {
      assert.deepEqual(summary.capabilities, [
        { field: "bluetooth", values: ["full"], granted: true },
        { field: "camera", values: ['{"access":"full"}'], granted: true },
        { field: "features", values: ["gps", "nfc"], granted: true },
        { field: "location", values: ["denied"], granted: false },
        { field: "notifications", values: ["false"], granted: false },
      ]);
    }
  });

  test("summarizes policies for version-neutral consumers", () => {
    const policy = manifestSandboxSchema.parse({
      ...source,
      version: 2,
      network: "full",
      devices: [{ category: "hidraw", vendorId: "1532", productId: "0080" }],
    });
    const summary = sandboxSummary(policy);

    assert.equal(summary.supported, true);
    if (summary.supported) {
      assert.equal(summary.version, 2);
      assert.equal(summary.network, "full");
      assert.deepEqual(summary.devices, [
        { category: "hidraw", vendorId: "1532", productId: "0080" },
      ]);
    }

    assert.deepEqual(sandboxSummary({ version: 3 } as unknown as SandboxPolicy), {
      supported: false,
      version: 3,
    });
  });
});
