import { z } from "zod";

import { projectSandboxV1 } from "#pipeline/sandbox";
import { sandboxV1Schema } from "#pipeline/sandbox-v1";
import {
  type TrustedCatalogEntry,
  type TrustedCatalogSnapshot,
  sandboxPolicyHash,
  trustedCatalogAppBase,
  trustedCatalogAppSchema,
  trustedCatalogHashSchema,
} from "#pipeline/tuf/catalog-common";

export const trustedCatalogV1Schema = z
  .object({
    version: z.literal(1),
    revision: trustedCatalogHashSchema,
    generatedAt: z.iso.datetime(),
    apps: z.array(
      trustedCatalogAppSchema(
        z.object({ sha256: trustedCatalogHashSchema, policy: sandboxV1Schema }).strict(),
      ),
    ),
  })
  .strict();

export function createTrustedCatalogV1(
  entries: TrustedCatalogEntry[],
  snapshot: TrustedCatalogSnapshot,
  now = new Date(snapshot.generatedAt),
  revoked = new Set<string>(),
) {
  const apps = entries.flatMap((entry) => {
    const sandbox = projectSandboxV1(entry.app.sandbox);

    if (!sandbox) {
      return [];
    }

    const base = trustedCatalogAppBase(entry, now, revoked);

    return [
      {
        id: base.id,
        slug: base.slug,
        status: base.status,
        publisher: base.publisher,
        sandbox: { sha256: sandboxPolicyHash(sandbox), policy: sandbox },
        release: base.release,
      },
    ];
  });

  return trustedCatalogV1Schema.parse({ version: 1, ...snapshot, apps });
}
