# Versioning

Published APIs, signed catalogs, and sandbox policies are versioned contracts. Once a version is
published, its schema and field meanings are frozen. Any change to a published shape, including an
added field or enum value, needs a new version. Existing versions keep working while they are
published. A version can be retired as a whole once nothing depends on it.

## API and catalog versions

| Contract | API           | TUF target        | Sandbox field                         |
| -------- | ------------- | ----------------- | ------------------------------------- |
| v1       | `/api/v1/...` | `catalog.json`    | Bare sandbox v1 policy                |
| v2       | `/api/v2/...` | `catalog-v2.json` | `{ "version": N, "policy": { ... } }` |

API v1 and `catalog.json` only include apps with a v1 sandbox policy. The policy is published
directly, without a wrapper. API v2 and `catalog-v2.json` include every app. In those outputs, each
policy sits in an envelope: `{ "version": N, "policy": { ... } }`. The signed v2 catalog hashes the
whole envelope, including `version`. The signed v1 catalog hashes the bare policy.

The TUF repository is served at `/tuf/`. `/api/v1/tuf/` is a legacy alias.

## Sandbox policies

Sandbox policy versions are separate from API and catalog versions. API v2 and `catalog-v2.json`
accept any policy version in the `{ version, policy }` envelope. A new sandbox version does not need
a new API or catalog target.

Clients check `version` first and use the matching runtime schema. They must refuse apps whose
version they do not support. Changing the meaning of an existing field, category, or access rule
requires a new sandbox version.

## Adding versions

Each contract has one registration point:

- Sandbox versions add `pipeline/sandbox-v<N>.ts` with its schemas, payload parser, and summary
  projector, then add its module to `sandboxVersions` in `pipeline/sandbox.ts`. API v2, the v2
  catalog, and the site read from that registry. Scalar, boolean, numeric, and string-list top-level
  fields are included in the summary automatically, so app permission cards, catalog filters, and
  search indexes follow the policy data without site edits. Structured fields appear as a JSON
  string until the module provides a custom summary projection.
- Signed catalog versions add `pipeline/tuf/catalog-v<N>.ts` with its schema and builder, then
  register it in `pipeline/tuf/catalogs.ts`. Signing, validation, and static serving follow that
  registry.
- API versions add `src/lib/api/v<N>.ts` with the version, sandbox schema, and resource projection,
  then register it in `apiVersions` in `src/lib/api/index.ts`. The shared API schema factory builds
  the wire schema and JSON Schema, and API validation follows the same registry.

Existing contracts are immutable while they are published. Do not edit an existing API schema,
catalog schema, or sandbox schema to add fields, widen or narrow enums, change optionality, or
change meanings. Additive changes still need a new version because strict clients may reject
unknown fields. Register the new version beside the old ones. Security fixes that change statuses,
revocations, or availability stay within the existing schema.

Contract tests in `tests/published-contracts.test.ts` pin field lists, required fields, enums, and
sample payloads for every published version. Update those tests only when registering a new version
or retiring an old one.

## Retiring versions

Versions are immutable while published, but they are not permanent. A version can be removed once
no published app uses it and clients have had time to move to a newer version.

Each version module is self-contained so it can be deleted without changing the remaining versions.
To retire a version:

1. Confirm no manifest or published catalog target still emits it.
2. Remove the version module, its registry entry, and any version-specific helpers that reference
   it.
3. Remove any API or catalog target that publishes only that version. Sandbox v1, API v1, and
   `catalog.json` are tied together: API v1 and `catalog.json` only include v1 policies, so retiring
   sandbox v1 retires both targets. Also remove version-specific routes and aliases, such as the
   legacy `/api/v1/tuf/` route.
4. Update validators, contract tests, and documentation that reference the retired version. The API
   and catalog validators read the registries, so they follow the remaining versions.

Retiring a published API or catalog target is a breaking change for clients that still use it. Do it
only after a deprecation period and after announcing the replacement version. Never edit a version to
make it fit a newer shape. Retire it and keep the newer version.
