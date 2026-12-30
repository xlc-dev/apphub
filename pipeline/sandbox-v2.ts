import { z } from "zod";

import { type SandboxVersionModule, summarizeSandboxPolicy } from "#pipeline/sandbox-common";

export const namedFilesystemLocations = [
  "home",
  "desktop",
  "documents",
  "downloads",
  "music",
  "pictures",
  "public-share",
  "templates",
  "videos",
  "removable-media",
] as const;

export const maximumFilesystemRules = 50;

export const maximumDeviceRules = 50;

const deviceCategories = [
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
] as const;

const scopedDeviceCategories = ["input", "hidraw", "camera", "usb", "serial", "optical"] as const;

const usbDeviceIdSchema = z
  .string()
  .regex(/^[0-9a-f]{4}$/, "Must be four lowercase hexadecimal digits");

const scopedDeviceSchema = z
  .object({
    category: z.enum(scopedDeviceCategories),
    vendorId: usbDeviceIdSchema,
    productId: usbDeviceIdSchema.optional(),
  })
  .strict();

const devicePermissionSchema = z.union([z.enum(deviceCategories), scopedDeviceSchema]);

type DevicePermission = z.infer<typeof devicePermissionSchema>;

const devicePermissionKey = (device: DevicePermission) =>
  typeof device === "string"
    ? device
    : `${device.category}:${device.vendorId}:${device.productId ?? "*"}`;

const maximumLocationLength = 4096;

const filesystemLocationSchema = z.enum(namedFilesystemLocations);

function isPathWithin(location: string, root: string) {
  return location === root || location.startsWith(`${root}/`);
}

function isWithinSystemRoot(location: string, root: string) {
  return root === "/" ? location === "/" : isPathWithin(location, root);
}

const blockedFilesystemRoots = ["/run", "/var/run", "/tmp", "/var/tmp"] as const;

const readOnlySystemRoots = [
  "/",
  "/etc",
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib64",
  "/lib32",
  "/boot",
  "/opt",
  "/var",
] as const;

function hasControlCharacters(value: string) {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);

    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }

  return false;
}

const filesystemPathPattern =
  /^(?:~\/|\/)(?!\/)(?!.*\/\/)(?!.*\/(?:\.{1,2})(?:\/|$))(?!.*\/$)[^/]+(?:\/[^/]+)*$/;

const filesystemPathSchema = z
  .string()
  .max(maximumLocationLength)
  .regex(filesystemPathPattern, "Must be a normalized ~/ home path or absolute folder path")
  .refine((value) => !hasControlCharacters(value), "Must not contain control characters");

const filesystemRuleSchema = z
  .object({
    location: z.union([filesystemLocationSchema, filesystemPathSchema]),
    access: z.enum(["read-only", "read-write", "deny"]),
  })
  .strict()
  .superRefine((rule, context) => {
    if (!rule.location.startsWith("/")) {
      return;
    }

    if (isPathWithin(rule.location, "/dev")) {
      context.addIssue({
        code: "custom",
        path: ["location"],
        message: "Grant devices through the devices field, not /dev filesystem paths",
      });
    }

    if (isPathWithin(rule.location, "/proc")) {
      context.addIssue({
        code: "custom",
        path: ["location"],
        message: "Host /proc paths are not allowed",
      });
    }

    if (isPathWithin(rule.location, "/sys") && rule.access === "read-write") {
      context.addIssue({
        code: "custom",
        path: ["access"],
        message: "Sysfs access must be read-only",
      });
    }

    for (const root of blockedFilesystemRoots) {
      if (isPathWithin(rule.location, root)) {
        context.addIssue({
          code: "custom",
          path: ["location"],
          message: `Host ${root} paths are not allowed`,
        });
        break;
      }
    }

    for (const root of readOnlySystemRoots) {
      if (!isWithinSystemRoot(rule.location, root)) {
        continue;
      }

      if (rule.access === "read-write") {
        context.addIssue({
          code: "custom",
          path: ["access"],
          message: `System root ${root} must not be read-write`,
        });
      }

      if (rule.access === "deny") {
        context.addIssue({
          code: "custom",
          path: ["access"],
          message: `System root ${root} cannot be denied`,
        });
      }
    }
  });

const busNamePattern = /^[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)+$/;

function isValidBusRuleName(value: string) {
  if (!value.endsWith(".*")) {
    return busNamePattern.test(value);
  }

  const prefix = value.slice(0, -2);
  return prefix.split(".").length >= 3 && busNamePattern.test(prefix);
}

const busRuleSchema = z
  .object({
    name: z
      .string()
      .min(3)
      .max(255)
      .refine(
        isValidBusRuleName,
        "Must be an exact D-Bus name or a prefix ending in .* with at least three elements",
      ),
    access: z.enum(["see", "talk", "own"]),
  })
  .strict();

const uniqueBy = <T>(values: T[], key: (value: T) => string) =>
  new Set(values.map(key)).size === values.length;

const filteredBusRulesSchema = z
  .array(busRuleSchema)
  .min(1)
  .max(50)
  .refine((rules) => uniqueBy(rules, ({ name }) => name), "D-Bus names must be unique");

const busAccessSchema = z.discriminatedUnion("access", [
  z.object({ access: z.literal("none"), rules: z.array(busRuleSchema).length(0) }).strict(),
  z.object({ access: z.literal("filtered"), rules: filteredBusRulesSchema }).strict(),
  z.object({ access: z.literal("full"), rules: z.array(busRuleSchema).length(0) }).strict(),
]);

const desktopServicesSchema = z
  .object({
    notifications: z.boolean(),
    "media-controls": z.boolean(),
    "system-tray": z.boolean(),
    accessibility: z.boolean(),
    "network-information": z.boolean(),
    location: z.boolean(),
    bluetooth: z.boolean(),
    "online-accounts": z.boolean(),
  })
  .strict();

const maximumMediaPlayers = 20;

const mediaPlayerNameSchema = z
  .string()
  .max(255)
  .regex(
    /^org\.mpris\.MediaPlayer2\.[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)*(?:\.\*)?$/,
    "Must be an org.mpris.MediaPlayer2 player name",
  );

const ownershipSchema = z
  .object({
    application: z.boolean(),
    mediaPlayers: z
      .array(mediaPlayerNameSchema)
      .max(maximumMediaPlayers)
      .refine((names) => uniqueBy(names, (name) => name), "Media player names must be unique"),
  })
  .strict();

export const sandboxV2Schema = z
  .object({
    network: z.enum(["none", "full"]),
    display: z.enum(["none", "wayland", "x11", "wayland-or-x11"]),
    audio: z.enum(["none", "full"]),
    processes: z.enum(["isolated", "full"]),
    ipc: z.boolean(),
    filesystem: z
      .array(filesystemRuleSchema)
      .max(maximumFilesystemRules)
      .refine(
        (rules) => uniqueBy(rules, ({ location }) => location),
        "Filesystem locations must be unique",
      ),
    devices: z
      .array(devicePermissionSchema)
      .max(maximumDeviceRules)
      .refine((devices) => uniqueBy(devices, devicePermissionKey), "Device rules must be unique")
      .refine((devices) => {
        const scopedCategories = new Set<string>(
          devices.flatMap((device) => (typeof device === "string" ? [] : [device.category])),
        );

        return !devices.some(
          (device) => typeof device === "string" && scopedCategories.has(device),
        );
      }, "A scoped device rule cannot be combined with its broad category")
      .refine((devices) => {
        const broadScopedRules = new Set(
          devices.flatMap((device) =>
            typeof device === "string" || device.productId !== undefined
              ? []
              : [`${device.category}:${device.vendorId}`],
          ),
        );

        return !devices.some(
          (device) =>
            typeof device !== "string" &&
            device.productId !== undefined &&
            broadScopedRules.has(`${device.category}:${device.vendorId}`),
        );
      }, "A scoped device rule cannot be combined with a broader rule for the same device"),
    sessionBus: busAccessSchema,
    systemBus: busAccessSchema,
    desktopServices: desktopServicesSchema,
    ownership: ownershipSchema,
    securityKeys: z.boolean(),
    keyring: z.boolean(),
    polkit: z.boolean(),
    screenshots: z.boolean(),
    screenSharing: z.boolean(),
  })
  .strict()
  .describe(
    "Host access the app needs. Every app gets private storage and all unlisted access is denied.",
  )
  .meta({ title: "AppHub sandbox v2" });

export type SandboxV2 = z.infer<typeof sandboxV2Schema>;
export type SandboxV2Policy = SandboxV2 & { version: 2 };

export const sandboxV2PolicySchema = sandboxV2Schema.extend({ version: z.literal(2) }).strict();

export const sandboxV2ManifestSchema = sandboxV2PolicySchema;

export const sandboxV2Module = {
  version: 2,
  policySchema: sandboxV2PolicySchema,
  manifestSchema: sandboxV2ManifestSchema,
  parsePayload(payload: unknown) {
    return sandboxV2Schema.parse(payload);
  },
  summarize(policy: unknown) {
    return summarizeSandboxPolicy(2, sandboxV2PolicySchema.parse(policy));
  },
} satisfies SandboxVersionModule;
