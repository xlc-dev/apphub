import { createTrustedCatalogV1, trustedCatalogV1Schema } from "#pipeline/tuf/catalog-v1";
import { createTrustedCatalogV2, trustedCatalogV2Schema } from "#pipeline/tuf/catalog-v2";

export const trustedCatalogContracts = [
  {
    version: 1,
    target: "catalog.json",
    schema: trustedCatalogV1Schema,
    create: createTrustedCatalogV1,
  },
  {
    version: 2,
    target: "catalog-v2.json",
    schema: trustedCatalogV2Schema,
    create: createTrustedCatalogV2,
  },
] as const;

export type TrustedCatalogContract = (typeof trustedCatalogContracts)[number];
export type TrustedCatalogValue = ReturnType<TrustedCatalogContract["create"]>;
