# Catalog signing

AppHub uses a small TUF repository under `/tuf/`. The legacy `/api/v1/tuf/` path serves the same
files. The root role is offline. Targets, snapshot, timestamp, and revocation roles use separate
Ed25519 keys.

Two documents are long-lived and independently signed, so they are kept in version control:
`trust/root.json` and `trust/revocations.json`. The generated chain (`timestamp.json`,
`snapshot.json`, `targets.json`, and the catalog target) is written to `.generated/tuf/` and
replaced on every publication.

## Initial setup

On a trusted offline machine, run:

```sh
pnpm run create-tuf-root -- ../apphub-keys
```

Paths may be absolute, relative to the current working directory, or start with `~/`. The command
resolves symlinks, refuses to place private keys inside the checkout, and fails if
`trust/root.json` or `trust/revocations.json` already exists. It creates:

- `trust/root.json`, containing the self-signed public root.
- `trust/revocations.json`, containing the initial empty revocation state.
- one private PEM for each role in the external directory.

Store the targets, snapshot, and timestamp PEMs as repository Actions secrets named
`APPHUB_TUF_TARGETS_KEY`, `APPHUB_TUF_SNAPSHOT_KEY`, and `APPHUB_TUF_TIMESTAMP_KEY`. Store the
revocation PEM as the `APPHUB_TUF_REVOCATIONS_KEY` secret in the `catalog-revocation` environment.
Keep the root PEM offline. `create-tuf-root` gives the root a five-year expiry, and an expired root
fails verification for every build and client. Replace the root well before that date as a planned
rotation.

Keep the revocation key in the `catalog-revocation` environment so only that workflow receives it.
The environment must stay usable by its maintainers. A repository maintained by one person should
not require an approval count that the maintainer cannot satisfy. Protect `main` by requiring human
source changes to arrive through pull requests, and allow only the publication GitHub App to bypass
that rule for its generated-state commits. Configure every
signing secret before enabling production publication. Production always generates and validates
signed metadata. There is no unsigned deployment mode. Missing keys, missing trust metadata, or
invalid signatures fail the workflow.

## Publication

Each publication writes signed targets metadata, versioned snapshot metadata, and a short-lived
timestamp. The targets document names `catalog.json` and `catalog-v2.json`, both generated from the
same reviewed source state. The files are content-addressed under `.generated/tuf/` and served at
`/tuf/`, with `/api/v1/tuf/` as a legacy alias. Validation follows the complete timestamp to snapshot
to targets to catalog hash chain and compares each catalog with its expected projection.

Targets expire after 30 days, snapshot after 7, and timestamp after 2. Every publication renews all
three, so a repository that stops refreshing stops offering installs to clients that enforce expiry.

Each signed catalog lists only the current release. Every artifact entry records its URL,
architecture, size, SHA-256, inspection evidence, and `installable` flag. The app entry around it
ties that decision to the publisher identity, the full sandbox policy, and the app's lifecycle
status. [Versioning](versioning.md) defines which apps and sandbox shape each catalog publishes.

## Revocation

`trust/revocations.json` holds the list and is the source of truth. There is no second working copy:
the update command reads the current signed document, verifies its signature against the root, and
appends to it before signing a new version.

The `update-revocations` command only appends a SHA-256 and public reason:

```sh
pnpm run update-revocations
```

It requires `APPHUB_TUF_REVOCATIONS_KEY` and reads `APPHUB_REVOKE_SHA256` and `APPHUB_REVOKE_REASON`
together when adding a hash. With both omitted it only renews the expiry and bumps the version,
which is how a missed monthly renewal recovers. It refuses a duplicate hash, increments the document
version, and signs with the revocations key. It cannot approve, replace, or reinstate an artifact,
and there is no un-revoke path.

The signed file is committed to `trust/revocations.json`, so the raw GitHub copy at
`https://raw.githubusercontent.com/xlc-dev/apphub/main/trust/revocations.json` updates as soon as the
workflow commits. The site serves the same signed file at `/tuf/revocations.json` after the next
deployment, with `/api/v1/tuf/revocations.json` as a legacy alias. Either copy is valid when its
signature, version, expiry, and content pass the client checks.

A revocation applies to the app, not only to the hash. When any artifact of the latest release is
revoked, the app's status becomes `revoked` and every artifact of that release becomes
non-installable, including architectures that were not revoked themselves.

The document expires 45 days after signing. A renewal extends the expiry and bumps the version even
when no hash is added, because a resigned document is a new document. AppHub's own builds and
publication fail closed when the document is expired or cannot be verified, so the monthly
`Revoke AppImage` schedule is a production dependency rather than housekeeping.

The signed document is independent of the catalog chain and is not bound into snapshot metadata.
Clients therefore have to compare its `version` against their cached copy and reject a lower
version. Signature and expiry checks alone would accept a replayed older document.

## Rotation

Root updates must increment the root version by exactly one and carry signatures satisfying both the
old and new root roles. AppHub's verifier enforces both thresholds. Online role keys are rotated by
publishing such a root update, replacing the corresponding Actions secret, and generating fresh
metadata with the new key. Never delete the previous offline root material until clients have
accepted the replacement root.

Place the new role PEMs in a separate directory outside the repository and run:

```sh
pnpm run rotate-tuf-keys -- ../apphub-keys ../apphub-next-keys targets snapshot timestamp
```

Paths may be absolute, relative to the current working directory, or start with `~/`, and must
resolve outside the repository. The current directory must contain the current root key. The next
directory must contain
`<role>.private.pem` for every listed role. Rotating `root` requires both the current and next root
keys and replaces the root role with the new key. Rotating `revocations` also re-signs
`trust/revocations.json` with the new key while preserving the revocation list. The command writes
`trust/root.json` and, when needed, `trust/revocations.json` after verifying the old and new root
thresholds. If `trust/revocations.json` has expired, either rotate the `revocations` role or renew
revocations first, because an expired revocation document cannot be carried forward. Replace the
corresponding Actions secret for every rotated role. Run
`pnpm run generate-tuf` when `targets`, `snapshot`, or `timestamp` changed, then run
`pnpm run validate-tuf` before publishing. The root key stays offline and is never stored in Actions.
