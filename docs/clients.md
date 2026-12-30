# Client integration

AppHub's website and unsigned API are discovery interfaces. Any installer, package manager, catalog
frontend, or auditing tool can consume them, but installation authority comes from the signed
catalog. The protocol does not depend on a specific client implementation.

## Version selection

Discovery clients use `/api/v1` or `/api/v2`. Installing clients pick a signed TUF catalog target
from the current targets metadata. [Versioning](versioning.md) explains which apps and sandbox
fields each target contains.

`catalog.json` only includes apps with v1 policies and publishes the policy directly.
`catalog-v2.json` includes every app and wraps the policy as `{ "version": N, "policy": { ... } }`.
API v2 uses the same wrapper. A client that only understands v1 can use `catalog.json`. A client
that understands the wrapper can use `catalog-v2.json`, but it must still refuse policy versions it
does not implement.

```ts
const envelope = target === "catalog.json" ? { version: 1, policy: app.sandbox } : app.sandbox;

if (!supportedSandboxVersions.has(envelope.version)) {
  throw new Error("Unsupported sandbox policy version");
}

const policy = sandboxSchemas[envelope.version].parse(envelope.policy);
```

Published API, catalog, and sandbox versions are immutable. New fields and enum values only appear
in new versions. Clients should pin a supported version, validate responses against that version's
schema, and reject versions they do not support. Do not rely on unknown fields being ignored. In the
API v2 JSON Schema, `sandbox.policy` is an open object because API v2 accepts any sandbox version.
Use the schema for the version named in `sandbox.version`.

## Required verification for installers

An installing client must ship a trusted AppHub root and implement the normal TUF update sequence:
root, timestamp, snapshot, targets, and the catalog target. It must verify signatures, role
thresholds, versions, expiry, referenced lengths and hashes, and prevent rollback and freeze
attacks. Root keys rotate only through a root signed by the currently trusted root and the new root.

Before installing, a client must:

1. Refresh the independently signed revocation document and cache the last valid copy. Poll the raw
   copy described in [Catalog signing](signing.md#revocation) so revocations are seen before
   deployment. Reject a document whose `version` is lower than the cached copy, even when its
   signature and expiry are valid.
2. Refuse a known-revoked SHA-256 even if older catalog metadata still permits it.
3. Refuse installation when required metadata is expired or cannot be verified. A network failure
   may use unexpired cached metadata, but it must not bypass expiry or revocation checks.
4. Resolve the selected app and artifact in a signed catalog target the client supports. Do not treat
   a website link, custom URL scheme, or unsigned API response as installation authority.
5. Require status `current` or `stale`, `installable: true`, the requested architecture, and an
   exact match for URL, byte size, SHA-256, publisher identity, and sandbox-policy hash.
6. Download to a temporary file, enforce the signed byte limit while streaming, calculate SHA-256,
   and make the file available atomically only after it matches.
7. Use the version rules above. A `catalog.json` policy is always version 1. In `catalog-v2.json`,
   the version comes from the envelope. Validate the signed policy and apply it with default-deny
   semantics. Refuse an app whose policy version is unsupported. Resolve `~/` paths against the
   launching user's home and treat them literally. If a requested path is unavailable, refuse to
   launch. Never fall back to an unsandboxed launch when policy setup fails.

Read-only clients that never install or launch an artifact may use the unsigned discovery API. They
should still use its snapshot revision to avoid combining records from different catalog versions.

Revocation is app-wide in the signed catalog. [Catalog signing](signing.md#revocation) defines the
status and `installable` consequences. The checks above exclude revoked apps.

## Web handoff

The website opens `appimg://install?url=<encoded HTTPS URL>&sha256=<encoded lowercase SHA-256>`.
This handoff is only a selection hint so compatible clients can integrate with a browser. An
installer must locate the same URL and SHA-256 in the verified signed catalog and apply all checks
above. The custom URL alone does not authorize an installation. Other clients may discover and
select artifacts directly from the API without implementing this URL scheme.

Metadata refresh must never execute, mount, or unsafely extract an AppImage. If a client performs
additional archive inspection, it must use a disposable unprivileged worker with strict resource
limits and reject traversal and unsafe links.

## Required rejection tests

An installing client should prove that quarantined, unavailable, revoked, wrong-hash, wrong-size,
wrong-architecture, expired, rolled-back, unsigned, and permission-expanded targets cannot install.
It should also cover a valid cached catalog during a temporary network outage and an emergency
revocation of an otherwise valid cached target.

Until an installer performs these checks, AppHub's signed catalog cannot protect that installer's
downloads or launches.
