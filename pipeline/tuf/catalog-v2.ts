import { z } from "zod";

import { publishedSandbox } from "#pipeline/sandbox";
import {
  type TrustedCatalogEntry,
  type TrustedCatalogSnapshot,
  sandboxPolicyHash,
  trustedCatalogAppBase,
  trustedCatalogAppSchema,
  trustedCatalogHashSchema,
} from "#pipeline/tuf/catalog-common";

export const trustedCatalogV2Schema = z
  .object({
    version: z.literal(2),
    revision: trustedCatalogHashSchema,
    generatedAt: z.iso.datetime(),
    apps: z.array(
      trustedCatalogAppSchema(
        z
          .object({
            version: z.number().int().positive(),
            sha256: trustedCatalogHashSchema,
            policy: z.record(z.string(), z.unknown()),
          })
          .strict(),
      ),
    ),
  })
  .strict();

export function createTrustedCatalogV2(
  entries: TrustedCatalogEntry[],
  snapshot: TrustedCatalogSnapshot,
  now = new Date(snapshot.generatedAt),
  revoked = new Set<string>(),
) {
  const apps = entries.map((entry) => {
    const sandbox = publishedSandbox(entry.app.sandbox);

    return {
      ...trustedCatalogAppBase(entry, now, revoked),
      sandbox: { ...sandbox, sha256: sandboxPolicyHash(sandbox) },
    };
  });

  return trustedCatalogV2Schema.parse({ version: 2, ...snapshot, apps });
}
