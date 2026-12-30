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
  desktopServices: {
    notifications: false,
    "media-controls": false,
    "system-tray": false,
    accessibility: false,
    "network-information": false,
    location: false,
    bluetooth: false,
    "online-accounts": false,
  },
  ownership: {
    application: false,
    mediaPlayers: [],
  },
  securityKeys: false,
  keyring: false,
  polkit: false,
  screenshots: false,
  screenSharing: false,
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
    for (const location of ["~/Games", "/srv/data", "~/a/b", "/srv/app data"]) {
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
      for (const access of ["read-only", "read-write", "deny"]) {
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
        sandboxV2Schema.safeParse(policy([{ location, access: "deny" }])).success,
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

  test("accepts deny rules for non-system locations", () => {
    for (const location of [
      "~/Games",
      "/home/user/Games",
      "/srv/app",
      "documents",
      "removable-media",
    ]) {
      assert.equal(
        sandboxV2Schema.safeParse(policy([{ location, access: "deny" }])).success,
        true,
        location,
      );
    }
  });

  test("rejects read-write and deny rules for system roots", () => {
    for (const access of ["read-only", "read-write", "deny"]) {
      assert.equal(
        sandboxV2Schema.safeParse(policy([{ location: "/", access }])).success,
        false,
        `/ ${access}`,
      );
    }

    for (const location of [
      "/etc",
      "/etc/foo",
      "/usr",
      "/usr/local",
      "/bin",
      "/sbin",
      "/lib",
      "/lib64",
      "/lib32",
      "/boot",
      "/opt",
      "/opt/data",
      "/var",
      "/var/log",
    ]) {
      assert.equal(
        sandboxV2Schema.safeParse(policy([{ location, access: "read-write" }])).success,
        false,
        `${location} read-write`,
      );
      assert.equal(
        sandboxV2Schema.safeParse(policy([{ location, access: "deny" }])).success,
        false,
        `${location} deny`,
      );
      assert.equal(
        sandboxV2Schema.safeParse(policy([{ location, access: "read-only" }])).success,
        true,
        `${location} read-only`,
      );
    }
  });

  test("rejects explicit rules for blocked host roots", () => {
    for (const location of [
      "/run",
      "/run/user/1000",
      "/var/run",
      "/var/run/dbus",
      "/tmp",
      "/tmp/.X11-unix",
      "/var/tmp",
    ]) {
      for (const access of ["read-only", "read-write", "deny"]) {
        assert.equal(
          sandboxV2Schema.safeParse(policy([{ location, access }])).success,
          false,
          `${location} ${access}`,
        );
      }
    }
  });
});

describe("sandbox v2 devices", () => {
  const devices = [
    "gpu",
    "drm",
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

  test("accepts gpu and drm together", () => {
    assert.equal(
      sandboxV2Schema.safeParse({ ...base, filesystem: [], devices: ["gpu", "drm"] }).success,
      true,
    );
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
      ["drm", "drm"],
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
      [{ category: "drm", vendorId: "1002" }],
      [{ category: "gpu", vendorId: "10de" }],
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

describe("sandbox v2 D-Bus rules", () => {
  const bus = (name: string, access: "see" | "talk" | "own" = "talk") => ({
    access: "filtered" as const,
    rules: [{ name, access }],
  });

  test("accepts exact names and prefix rules", () => {
    for (const name of [
      "org.example.Service",
      "org.example.Service.*",
      "org.mozilla.zen.*",
      "a.b.c.*",
    ]) {
      assert.equal(
        sandboxV2Schema.safeParse({ ...base, filesystem: [], sessionBus: bus(name) }).success,
        true,
        name,
      );
    }
  });

  test("rejects broad or malformed prefix rules", () => {
    for (const name of [
      "org.*",
      "org.example.*",
      "org.example.Service*",
      "org.example.Service.*.foo",
      "org.example..*",
      "org.example.Service.*.*",
    ]) {
      assert.equal(
        sandboxV2Schema.safeParse({ ...base, filesystem: [], sessionBus: bus(name) }).success,
        false,
        name,
      );
    }
  });

  test("allows prefix rules for see, talk, and own", () => {
    for (const access of ["see", "talk", "own"] as const) {
      assert.equal(
        sandboxV2Schema.safeParse({
          ...base,
          filesystem: [],
          sessionBus: bus("org.example.Service.*", access),
        }).success,
        true,
        access,
      );
    }
  });
});

describe("sandbox v2 desktop services and ownership", () => {
  const desktopServices = {
    notifications: true,
    "media-controls": true,
    "system-tray": true,
    accessibility: true,
    "network-information": true,
    location: true,
    bluetooth: true,
    "online-accounts": true,
  };

  test("accepts every desktop service and media player ownership", () => {
    const policy = {
      ...base,
      filesystem: [],
      desktopServices,
      ownership: {
        application: true,
        mediaPlayers: [
          "org.mpris.MediaPlayer2.FileZManager",
          "org.mpris.MediaPlayer2.com.gitlab.lzzed07.FileZManager",
          "org.mpris.MediaPlayer2.org.example.App.*",
        ],
      },
    };

    assert.equal(sandboxV2Schema.safeParse(policy).success, true);
  });

  test("requires desktopServices and ownership", () => {
    const missingDesktopServices: Record<string, unknown> = { ...base, filesystem: [] };
    delete missingDesktopServices.desktopServices;
    assert.equal(sandboxV2Schema.safeParse(missingDesktopServices).success, false);

    const missingOwnership: Record<string, unknown> = { ...base, filesystem: [] };
    delete missingOwnership.ownership;
    assert.equal(sandboxV2Schema.safeParse(missingOwnership).success, false);
  });

  test("rejects unknown desktop services and non-boolean values", () => {
    assert.equal(
      sandboxV2Schema.safeParse({
        ...base,
        filesystem: [],
        desktopServices: { ...base.desktopServices, keyring: true },
      }).success,
      false,
    );
    assert.equal(
      sandboxV2Schema.safeParse({
        ...base,
        filesystem: [],
        desktopServices: { ...base.desktopServices, notifications: "yes" },
      }).success,
      false,
    );
    assert.equal(
      sandboxV2Schema.safeParse({
        ...base,
        filesystem: [],
        desktopServices: { notifications: true },
      }).success,
      false,
    );
  });

  test("validates media player ownership names", () => {
    const withMediaPlayers = (mediaPlayers: string[]) => ({
      ...base,
      filesystem: [],
      ownership: { application: true, mediaPlayers },
    });

    for (const name of [
      "org.mpris.MediaPlayer2",
      "org.mpris.MediaPlayer2.*",
      "org.mpris.MediaPlayer2.foo/bar",
      "org.mpris.MediaPlayer2.foo..bar",
      "com.example.Player",
    ]) {
      assert.equal(sandboxV2Schema.safeParse(withMediaPlayers([name])).success, false, name);
    }

    assert.equal(
      sandboxV2Schema.safeParse(
        withMediaPlayers(["org.mpris.MediaPlayer2.foo", "org.mpris.MediaPlayer2.foo"]),
      ).success,
      false,
    );

    const many = Array.from(
      { length: 21 },
      (_, index) => `org.mpris.MediaPlayer2.player${index}`,
    );
    assert.equal(sandboxV2Schema.safeParse(withMediaPlayers(many)).success, false);
    assert.equal(sandboxV2Schema.safeParse(withMediaPlayers(many.slice(0, 20))).success, true);
  });

  test("rejects unknown ownership fields and non-boolean application", () => {
    assert.equal(
      sandboxV2Schema.safeParse({
        ...base,
        filesystem: [],
        ownership: { ...base.ownership, extra: true },
      }).success,
      false,
    );
    assert.equal(
      sandboxV2Schema.safeParse({
        ...base,
        filesystem: [],
        ownership: { application: "yes", mediaPlayers: [] },
      }).success,
      false,
    );
  });

  test("summarizes desktop services and ownership as capabilities", () => {
    const summary = summarizeSandboxPolicy(2, {
      ...sandboxV2Schema.parse({ ...base, filesystem: [] }),
      desktopServices: { ...base.desktopServices, notifications: true, "system-tray": true },
      ownership: {
        application: true,
        mediaPlayers: ["org.mpris.MediaPlayer2.FileZManager"],
      },
    });

    assert.equal(summary.supported, true);
    if (summary.supported) {
      assert.deepEqual(summary.capabilities, [
        { field: "desktop-services", values: ["notifications", "system-tray"], granted: true },
        {
          field: "ownership",
          values: ["application", "org.mpris.MediaPlayer2.FileZManager"],
          granted: true,
        },
      ]);
    }
  });
});

describe("sandbox v2 additional permissions", () => {
  test("requires every additional permission boolean", () => {
    for (const field of ["securityKeys", "keyring", "polkit", "screenshots", "screenSharing"]) {
      const missing: Record<string, unknown> = { ...base, filesystem: [] };
      delete missing[field];

      assert.equal(sandboxV2Schema.safeParse(missing).success, false, field);
    }
  });

  test("rejects non-boolean additional permissions", () => {
    for (const field of ["securityKeys", "keyring", "polkit", "screenshots", "screenSharing"]) {
      assert.equal(
        sandboxV2Schema.safeParse({ ...base, filesystem: [], [field]: "yes" }).success,
        false,
        field,
      );
    }
  });

  test("summarizes granted additional permissions", () => {
    const summary = summarizeSandboxPolicy(2, {
      ...sandboxV2Schema.parse({ ...base, filesystem: [] }),
      securityKeys: true,
      keyring: true,
      polkit: false,
      screenshots: true,
      screenSharing: false,
    });

    assert.equal(summary.supported, true);
    if (summary.supported) {
      assert.deepEqual(summary.capabilities, [
        {
          field: "permissions",
          values: ["securityKeys", "keyring", "screenshots"],
          granted: true,
        },
      ]);
    }
  });
});

describe("versioned sandbox declarations", () => {
  const v2Source = { ...base, filesystem: [] };
  const v1Source: Record<string, unknown> = { ...base, filesystem: [] };
  delete v1Source.desktopServices;
  delete v1Source.ownership;
  delete v1Source.securityKeys;
  delete v1Source.keyring;
  delete v1Source.polkit;
  delete v1Source.screenshots;
  delete v1Source.screenSharing;

  test("treats an unversioned source policy as v1", () => {
    const policy = manifestSandboxSchema.parse(v1Source);

    assert.equal(policy.version, 1);
    assert.equal("version" in sandboxPolicySchema.parse(policy), true);
    assert.deepEqual(projectSandboxV1(policy), v1Source);
  });

  test("accepts an explicit version 1 source policy", () => {
    const policy = manifestSandboxSchema.parse({ ...v1Source, version: 1 });

    assert.equal(policy.version, 1);
    assert.deepEqual(projectSandboxV1(policy), v1Source);
  });

  test("requires version 2 for new permission features", () => {
    const v2 = {
      ...v2Source,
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
        ...v1Source,
        version: 1,
        devices: [{ category: "hidraw", vendorId: "1532" }],
      }).success,
      false,
    );
  });

  test("keeps new v2 values out of version 1", () => {
    const v1 = { ...v1Source, version: 1 };

    assert.equal(
      manifestSandboxSchema.safeParse({
        ...v1,
        filesystem: [{ location: "~/Games", access: "deny" }],
      }).success,
      false,
    );
    assert.equal(
      manifestSandboxSchema.safeParse({
        ...v1,
        devices: ["drm"],
      }).success,
      false,
    );
    assert.equal(
      manifestSandboxSchema.safeParse({
        ...v1,
        sessionBus: {
          access: "filtered",
          rules: [{ name: "org.example.Service.*", access: "talk" }],
        },
      }).success,
      false,
    );
  });

  test("publishes a version envelope and cannot project v2 into v1", () => {
    const policy = manifestSandboxSchema.parse({
      ...v2Source,
      version: 2,
      devices: [{ category: "hidraw", vendorId: "1532" }],
    });

    assert.deepEqual(publishedSandbox(policy), {
      version: 2,
      policy: {
        ...v2Source,
        devices: [{ category: "hidraw", vendorId: "1532" }],
      },
    });
    assert.equal(projectSandboxV1(policy), undefined);
  });

  test("summarizes new top-level fields without summary changes", () => {
    const summary = summarizeSandboxPolicy(3, {
      ...sandboxV2Schema.parse(v2Source),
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
      ...v2Source,
      version: 2,
      network: "full",
      filesystem: [{ location: "~/Games", access: "deny" }],
      devices: [{ category: "hidraw", vendorId: "1532", productId: "0080" }],
    });
    const summary = sandboxSummary(policy);

    assert.equal(summary.supported, true);
    if (summary.supported) {
      assert.equal(summary.version, 2);
      assert.equal(summary.network, "full");
      assert.deepEqual(summary.filesystem, [{ location: "~/Games", access: "deny" }]);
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
