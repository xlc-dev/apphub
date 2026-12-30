import { type ZodType, z } from "zod";

import type { SandboxSummary } from "#pipeline/sandbox-common";
import {
  type SandboxV1,
  type SandboxV1Policy,
  sandboxV1Module,
  sandboxV1Schema,
} from "#pipeline/sandbox-v1";
import { sandboxV2Module } from "#pipeline/sandbox-v2";

export type {
  SandboxBusAccess,
  SandboxBusRule,
  SandboxCapability,
  SandboxDevice,
  SandboxFilesystemRule,
  SandboxSummary,
} from "#pipeline/sandbox-common";
export type { SandboxV1Policy } from "#pipeline/sandbox-v1";
export type { SandboxV2Policy } from "#pipeline/sandbox-v2";

const sandboxVersions = [sandboxV1Module, sandboxV2Module] as const;

type RegisteredSandboxVersion = (typeof sandboxVersions)[number];

export type SandboxPolicy = z.output<RegisteredSandboxVersion["policySchema"]>;

function sandboxUnion<T>(schemas: readonly ZodType[]): ZodType<T> {
  if (schemas.length === 1) {
    return schemas[0] as ZodType<T>;
  }

  return z.union(schemas as [ZodType, ZodType, ...ZodType[]]) as unknown as ZodType<T>;
}

export const sandboxPolicySchema = sandboxUnion<SandboxPolicy>(
  sandboxVersions.map(({ policySchema }) => policySchema),
);

export const manifestSandboxSchema = sandboxUnion<SandboxPolicy>(
  sandboxVersions.map(({ manifestSchema }) => manifestSchema),
);

export const publishedSandboxSchema = z
  .object({
    version: z.number().int().positive().describe("Sandbox policy version"),
    policy: z
      .record(z.string(), z.unknown())
      .describe("Policy fields for the matching sandbox version"),
  })
  .strict()
  .describe("Versioned sandbox policy envelope. Validate policy against the matching version.");

export type PublishedSandbox = z.infer<typeof publishedSandboxSchema>;

function sandboxVersion(version: number) {
  return sandboxVersions.find((candidate) => candidate.version === version);
}

export function sandboxPolicyPayload(policy: SandboxPolicy): Record<string, unknown> {
  const registered = sandboxVersion(policy.version);

  if (!registered) {
    throw new Error(`Unsupported sandbox version: ${policy.version}`);
  }

  const { version: _version, ...payload } = policy;

  return registered.parsePayload(payload);
}

export function sandboxSummary(policy: SandboxPolicy): SandboxSummary {
  const registered = sandboxVersion(policy.version);

  if (!registered) {
    return { supported: false, version: policy.version };
  }

  return registered.summarize(policy);
}

export function publishedSandbox(policy: SandboxPolicy): PublishedSandbox {
  return publishedSandboxSchema.parse({
    version: policy.version,
    policy: sandboxPolicyPayload(policy),
  });
}

export function isSandboxV1Policy(policy: SandboxPolicy): policy is SandboxV1Policy {
  return policy.version === 1;
}

export function projectSandboxV1(policy: SandboxPolicy): SandboxV1 | undefined {
  if (!isSandboxV1Policy(policy)) {
    return undefined;
  }

  const { version: _version, ...payload } = policy;

  return sandboxV1Schema.parse(payload);
}
