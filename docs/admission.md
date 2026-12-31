# Admission and provenance

[Application policy](app-policy.md) decides which listings may be added. This document covers what
happens after a manifest is merged: which releases become installable and what AppHub records about
their origin.

## Release admission

Merging `apps/<slug>.json` into `main` is AppHub's human approval boundary. The reviewed manifest
chooses the application identity, upstream release source, publisher claim, asset patterns, and
sandbox permissions. There is no separate approval for each ordinary release.

After a manifest is merged, refresh workers automatically accept a newer AppImage only when all of
the following remain true:

- the release comes from the configured source and its durable provider owner and project identities
  have not changed.
- the asset name matches exactly one architecture declared by the reviewed manifest.
- the downloaded byte count and any publisher checksum agree.
- bounded inspection confirms the expected ELF architecture and a structurally valid AppImage
  runtime and archive.
- the SHA-256 and inspection evidence are recorded in the generated release state.
- the artifact is not revoked.

New AppImages are hashed while streaming and are never executed, mounted, or extracted. The worker
checks the ELF class and machine, requires the AppImage runtime marker, and performs bounded
structural validation of the embedded ISO9660, SquashFS, or DwarFS archive. Invalid archive bounds,
excessive inode counts, malformed headers, unexpected architectures, and oversized files fail the
refresh. An artifact without recorded inspection evidence cannot become installable.

A normal release may change its version, URL, size, and SHA-256 without human intervention. Those
are observations produced by the trusted refresh workflow, not maintained policy.

Changing the source, publisher declaration, asset patterns, sandbox permissions, or any other
manifest field requires a reviewed pull request. Provider ownership transfer, changed bytes at the
same durable asset identity, checksum disagreement, malformed files, and other integrity failures do
not publish new state. AppHub retains the last-known-good release or quarantines the listing.

## Origin

Every app has one reviewed AppImage origin:

- `upstream`: the upstream project publishes the exact AppImage source in its own repository, or
  explicitly links to it from a project-controlled page.
- `third-party`: someone else builds or publishes the AppImage.

An upstream claim needs an evidence URL reviewed in the catalog pull request. It does not mean
AppHub controls or audits the upstream project.

The evidence method records which case applies: `upstream-repository` when the AppImage is published
in the upstream project's own repository, and `upstream-link` when a project-controlled page links
to a build hosted elsewhere. Validation requires `upstream-repository` evidence to point inside the
configured release repository, and generated apps require `upstream-link` evidence to point inside
the release repository or another project URL from the app metadata. This checks the recorded link
relationship, not project ownership.

The pull request records who submitted the listing, and the reviewed manifest can store that person
as `submittedBy`. That person is not necessarily the app developer.

The app page always shows who publishes the AppImage, derived from the release source: the first
path segment for GitHub and Codeberg, the namespace without the project for GitLab, and the host for
a release feed. For a third-party listing this appears as "AppImage by" or "AppImage from".

Listing attribution is shown separately as "Submitted by" when it adds information. `submittedBy`
is used when present, otherwise the first human GitHub account that added the manifest from
repository history. It is omitted when it matches the AppImage publisher. This is attribution, not
an endorsement. The signed catalog's publisher identity remains the release source.

## Recorded provenance

Generated data records where metadata, media, releases, and files came from. This can include:

- Provider and source URL.
- Project, owner, release, and asset IDs.
- Last refresh attempt and success times for generated sources.
- One SHA-256 calculated by AppHub from downloaded bytes.
- The source of a matching upstream checksum, when one is published.
- Signatures published by the source.

AppHub compares published SHA-256 hashes with its own. A mismatch fails generation. Signature URLs
are kept as evidence, but AppHub does not verify those signatures.

Repository renames are accepted when the provider's project and owner IDs stay the same. Transfers,
identity changes, feed URL changes, changed bytes, or a recorded architecture that disappears
quarantine the update. An architecture added to a release AppHub already recorded is accepted and
recorded as well. Moving to a new source needs a reviewed manifest change. Ordinary outages keep the
last-known-good data. See [Refresh behavior](workflows.md#refresh-failures-and-freshness) for the
complete policy.

## Guarantees and limits

AppHub guarantees only that the catalog passed its validation and that its SHA-256 identifies the
bytes downloaded during the recorded refresh.

AppHub does not guarantee that an application or AppImage is safe, malware-free, audited, correctly
sandboxed, endorsed by its upstream project, or unchanged after the recorded observation. An
`upstream` origin is a provenance statement, not a security certification. Users must still decide
whether they trust the project, publisher, release source, and requested host access.
