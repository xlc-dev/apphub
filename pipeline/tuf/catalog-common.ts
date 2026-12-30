import { createHash } from "node:crypto";

import { z } from "zod";

import { catalogStatus, catalogStatusSchema } from "#pipeline/refresh";
import {
  applicationSlugSchema,
  architectureSchema,
  artifactInspectionSchema,
  httpsUrlSchema,
} from "#pipeline/schema";
import type { App, CatalogProvenance, ReleaseLock } from "#pipeline/schema";
import { canonicalJson } from "#pipeline/tuf/metadata";

export const trustedCatalogHashSchema = z.string().regex(/^[a-f0-9]{64}$/);

const trustedArtifactSchema = z
  .object({
    architecture: architectureSchema,
    url: httpsUrlSchema,
    size: z.number().int().positive(),
    sha256: trustedCatalogHashSchema,
    inspection: artifactInspectionSchema.nullable(),
    installable: z.boolean(),
  })
  .strict();

export function trustedCatalogAppSchema<TSandboxSchema extends z.ZodType>(
  sandboxSchema: TSandboxSchema,
) {
  return z
    .object({
      id: z.string().min(1).max(255),
      slug: applicationSlugSchema,
      status: catalogStatusSchema,
      publisher: z
        .object({
          identity: z.string().min(1).max(500),
          evidence: httpsUrlSchema,
        })
        .strict(),
      sandbox: sandboxSchema,
      release: z
        .object({
          version: z.string().min(1).max(200),
          publishedAt: z.iso.datetime(),
          artifacts: z.array(trustedArtifactSchema).min(1).max(10),
        })
        .strict()
        .nullable(),
    })
    .strict();
}

export function sandboxPolicyHash(sandbox: unknown) {
  return createHash("sha256").update(canonicalJson(sandbox)).digest("hex");
}

export interface TrustedCatalogEntry {
  slug: string;
  app: App;
  lock: ReleaseLock;
}

export interface TrustedCatalogSnapshot {
  revision: string;
  generatedAt: string;
}

function publisherIdentity(provenance: CatalogProvenance) {
  const source = provenance.releaseSource;

  return JSON.stringify({
    provider: source.provider,
    ownerId: source.ownerId ?? null,
    projectId: source.projectId ?? null,
    configuredUrl: source.configuredUrl,
  });
}

export function trustedCatalogAppBase(
  { slug, app, lock }: TrustedCatalogEntry,
  now: Date,
  revoked: Set<string>,
) {
  const release = lock.releases[0];
  const refreshStatus = catalogStatus(
    app.provenance.refresh.metadata,
    app.provenance.refresh.releases,
    now,
  );
  const isRevoked = Boolean(release?.artifacts.some(({ sha256 }) => revoked.has(sha256)));
  const status = isRevoked ? "revoked" : refreshStatus;
  const mayInstall = status === "current" || status === "stale";

  return {
    id: app.id,
    slug,
    status,
    publisher: {
      identity: publisherIdentity(app.provenance),
      evidence: app.provenance.releaseSource.sourceUrl,
    },
    release: release
      ? {
          version: release.version,
          publishedAt: release.publishedAt,
          artifacts: release.artifacts.map(({ architecture, url, size, sha256, inspection }) => ({
            architecture,
            url,
            size,
            sha256,
            inspection: inspection ?? null,
            installable: Boolean(inspection) && mayInstall && !revoked.has(sha256),
          })),
        }
      : null,
  };
}
