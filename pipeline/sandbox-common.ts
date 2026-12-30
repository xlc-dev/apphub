import type { ZodType } from "zod";

export interface SandboxFilesystemRule {
  location: string;
  access: "read-only" | "read-write" | "deny";
}

export interface SandboxDevice {
  category: string;
  vendorId?: string;
  productId?: string;
}

export interface SandboxBusRule {
  name: string;
  access: "see" | "talk" | "own";
}

export interface SandboxBusAccess {
  access: "none" | "filtered" | "full";
  rules: SandboxBusRule[];
}

export interface SandboxDesktopServices {
  notifications: boolean;
  "media-controls": boolean;
  "system-tray": boolean;
  accessibility: boolean;
  "network-information": boolean;
  location: boolean;
  bluetooth: boolean;
  "online-accounts": boolean;
}

export interface SandboxOwnership {
  application: boolean;
  mediaPlayers: string[];
}

export interface SandboxCapability {
  field: string;
  values: string[];
  granted: boolean;
}

export type SandboxSummary =
  | {
      supported: true;
      version: number;
      network: "none" | "full";
      display: "none" | "wayland" | "x11" | "wayland-or-x11";
      audio: "none" | "full";
      processes: "isolated" | "full";
      ipc: boolean;
      filesystem: SandboxFilesystemRule[];
      devices: SandboxDevice[];
      sessionBus: SandboxBusAccess;
      systemBus: SandboxBusAccess;
      capabilities: SandboxCapability[];
    }
  | { supported: false; version: number };

type SandboxDeviceSource =
  | string
  | {
      category: string;
      vendorId: string;
      productId?: string | undefined;
    };

interface SummarizableSandboxPolicy {
  network: "none" | "full";
  display: "none" | "wayland" | "x11" | "wayland-or-x11";
  audio: "none" | "full";
  processes: "isolated" | "full";
  ipc: boolean;
  filesystem: SandboxFilesystemRule[];
  devices: SandboxDeviceSource[];
  sessionBus: SandboxBusAccess;
  systemBus: SandboxBusAccess;
  desktopServices?: SandboxDesktopServices | undefined;
  ownership?: SandboxOwnership | undefined;
  securityKeys?: boolean | undefined;
  keyring?: boolean | undefined;
  polkit?: boolean | undefined;
  screenshots?: boolean | undefined;
  screenSharing?: boolean | undefined;
  [field: string]: unknown;
}

export interface SandboxVersionModule {
  readonly version: number;
  readonly policySchema: ZodType;
  readonly manifestSchema: ZodType;
  parsePayload(payload: unknown): Record<string, unknown>;
  summarize(policy: unknown): SandboxSummary;
}

function summarizeDevices(devices: SandboxDeviceSource[]): SandboxDevice[] {
  return devices.map((device) => {
    if (typeof device === "string") {
      return { category: device };
    }

    const summary: SandboxDevice = {
      category: device.category,
      vendorId: device.vendorId,
    };

    if (device.productId !== undefined) {
      summary.productId = device.productId;
    }

    return summary;
  });
}

const knownPolicyFields = new Set([
  "version",
  "network",
  "display",
  "audio",
  "processes",
  "ipc",
  "filesystem",
  "devices",
  "sessionBus",
  "systemBus",
  "desktopServices",
  "ownership",
  "securityKeys",
  "keyring",
  "polkit",
  "screenshots",
  "screenSharing",
]);

const deniedCapabilityValues = new Set([
  "false",
  "none",
  "isolated",
  "disabled",
  "denied",
  "off",
  "no",
]);

function normalizeCapabilityValues(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return [String(value)];
  }
  if (Array.isArray(value)) {
    return [...new Set(value.flatMap(normalizeCapabilityValues))];
  }
  if (value !== null && typeof value === "object") {
    return [JSON.stringify(value)];
  }

  return [];
}

function summarizeExtraCapabilities(policy: object): SandboxCapability[] {
  return Object.entries(policy)
    .filter(([field]) => !knownPolicyFields.has(field))
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([field, value]) => {
      const values = normalizeCapabilityValues(value);

      if (values.length === 0) {
        return [];
      }

      return [
        {
          field,
          values,
          granted: values.some((item) => !deniedCapabilityValues.has(item.toLowerCase())),
        },
      ];
    });
}

function summarizeDesktopServices(services: SandboxDesktopServices): SandboxCapability[] {
  const values = Object.entries(services)
    .filter(([, granted]) => granted)
    .map(([service]) => service);

  if (values.length === 0) {
    return [];
  }

  return [{ field: "desktop-services", values, granted: true }];
}

function summarizeOwnership(ownership: SandboxOwnership): SandboxCapability[] {
  const values = [
    ...(ownership.application ? ["application"] : []),
    ...ownership.mediaPlayers,
  ];

  if (values.length === 0) {
    return [];
  }

  return [{ field: "ownership", values, granted: true }];
}

const booleanPermissionFields = [
  "securityKeys",
  "keyring",
  "polkit",
  "screenshots",
  "screenSharing",
] as const;

function summarizeBooleanPermissions(policy: SummarizableSandboxPolicy): SandboxCapability[] {
  const values = booleanPermissionFields.filter((field) => policy[field] === true);

  if (values.length === 0) {
    return [];
  }

  return [{ field: "permissions", values, granted: true }];
}

export function summarizeSandboxPolicy<T extends SummarizableSandboxPolicy>(
  version: number,
  policy: T,
): SandboxSummary {
  const capabilities = [
    ...summarizeExtraCapabilities(policy),
    ...(policy.desktopServices ? summarizeDesktopServices(policy.desktopServices) : []),
    ...(policy.ownership ? summarizeOwnership(policy.ownership) : []),
    ...summarizeBooleanPermissions(policy),
  ].sort((left, right) => left.field.localeCompare(right.field));

  return {
    supported: true,
    version,
    network: policy.network,
    display: policy.display,
    audio: policy.audio,
    processes: policy.processes,
    ipc: policy.ipc,
    filesystem: policy.filesystem,
    devices: summarizeDevices(policy.devices),
    sessionBus: policy.sessionBus,
    systemBus: policy.systemBus,
    capabilities,
  };
}
