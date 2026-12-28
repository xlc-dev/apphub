# API

AppHub provides a read-only JSON API under `/api/v1`. It is made of static files and needs no
authentication.

API v1 is the published contract. Existing fields, types, values, and meanings are stable. A change
to an existing response requires a new API version. New endpoints may be added when they do not
change an existing response.

## Endpoints

| Endpoint                                                | Response                              |
| ------------------------------------------------------- | ------------------------------------- |
| `/api/v1/schema.json`                                   | JSON Schema for API v1 responses      |
| `/api/v1/meta.json`                                     | Snapshot, freshness, and counts       |
| `/api/v1/apps.json`                                     | First application-summary page        |
| `/api/v1/apps/page/{page}.json`                         | Additional application-summary page   |
| `/api/v1/apps/{id}.json`                                | Application detail and latest release |
| `/api/v1/categories.json`                               | Non-empty categories                  |
| `/api/v1/categories/{id}.json`                          | First category-result page            |
| `/api/v1/categories/{id}/page/{page}.json`              | Additional category-result page       |
| `/api/v1/architectures.json`                            | Available architectures               |
| `/api/v1/architectures/{architecture}.json`             | First architecture-result page        |
| `/api/v1/architectures/{architecture}/page/{page}.json` | Additional architecture-result page   |
| `/api/v1/new.json`                                      | First recently-added page             |
| `/api/v1/new/page/{page}.json`                          | Additional recently-added page        |
| `/api/v1/updated.json`                                  | First latest-release page             |
| `/api/v1/updated/page/{page}.json`                      | Additional latest-release page        |
| `/api/v1/trending/{period}.json`                        | First download-ranking page           |
| `/api/v1/trending/{period}/page/{page}.json`            | Additional download-ranking page      |
| `/api/v1/tuf/root.json`                                 | TUF trust root                        |
| `/api/v1/tuf/timestamp.json`                            | TUF timestamp metadata                |
| `/api/v1/tuf/snapshot.json`                             | TUF snapshot metadata                 |
| `/api/v1/tuf/targets.json`                              | Signed install targets                |
| `/api/v1/tuf/{sha256}.catalog.json`                     | Signed catalog target                 |
| `/api/v1/tuf/revocations.json`                          | Independently signed revocations      |

TUF metadata is content-addressed. `catalog.json` is the target name recorded in the signed targets
metadata, and the served file is `{sha256}.catalog.json`. The immutable copies
`{version}.targets.json` and `{version}.snapshot.json` are served alongside the `targets.json` and
`snapshot.json` files that the snapshot and timestamp reference. See [Catalog signing](signing.md).

`root.json` and `revocations.json` come from the reviewed `trust/` directory. See
[Catalog signing](signing.md#revocation) for the revocation document's deployed and raw copies.

Application endpoints use AppStream IDs. Ranking periods are `week`, `month`, and `all-time`.

The paths above do not include the deployment base. The production GitHub Pages site uses `/apphub`.
URLs in API responses already include the active base path.

## Using the API

The GitHub Pages deployment allows browser requests from any origin. A self-hosted deployment must
do the same if third-party websites need to use its API.

There is no server-side search. Clients can download the paginated app summaries and search them
locally. AppHub's website uses a generated `/search-index.json` manifest for each locale, which
points to bounded shards under `/search-index/shards/`.

API and hosted-media URLs are paths on the AppHub origin. Resolve them against the origin of the
response. Upstream source and download URLs are absolute. `webUrl` points to the AppHub page, but a
client can build its own routes from `id` or `slug`.

`/api/v1/schema.json` uses JSON Schema Draft 2020-12. It describes every data response except the
schema file and the TUF metadata files, which follow their own signed formats.

## Snapshots and freshness

Every data response includes the same `revision` and `generatedAt` values. `revision` is a SHA-256
digest of the catalog snapshot. Compare it across requests to make sure pages came from the same
snapshot.

`generatedAt` is the time that revision was created. It does not change when the same snapshot is
built again. `downloadsUpdatedAt` is the date of the statistics snapshot, or `null` when none
exists.

`staleResources` counts data that has not refreshed within its configured time limit. Status and
incident counts summarize the same snapshot. A release's `publishedAt` is its publication date, not
the time AppHub checked it.

## Pagination

Collections use pages of 50 items:

```json
{
  "revision": "d7b8...",
  "generatedAt": "2026-08-26T15:00:00.000Z",
  "pagination": {
    "page": 1,
    "pageSize": 50,
    "totalItems": 120,
    "totalPages": 3,
    "previous": null,
    "next": "/apphub/api/v1/apps/page/2.json"
  },
  "items": []
}
```

Filtered collections also contain `filter`. New-app collections contain `windowDays`, and rankings
contain `period`. A ranking has `pagination: null` and `items: null` when there is not enough
history to calculate it.

The updated collection contains every app with a release, ordered by the release publication date.

## Applications

Collection pages contain summaries with identity, origin, categories, statistics, status, and the
latest release. They do not include descriptions, screenshots, sandbox rules, or downloads.
`latestRelease` is `null` when no release is known.

`/api/v1/apps/{id}.json` contains the full app record. This includes descriptions, translations,
screenshots, sandbox permissions, provenance, statistics, and the latest release. Downloads include
their size, the SHA-256 calculated by AppHub, inspection evidence, and an `installable` decision.
`latestRelease.notes` contains the latest release notes as plain text when the source provides them.
`submittedBy` names the listing submitter when the manifest records one or repository history
identifies a GitHub account. Artifact URLs can
remain in the machine-readable record for review and auditing. A client must never use API v1 alone
to authorize an installation: it must verify the signed TUF catalog and require an installable
`current` or `stale` target that exactly matches the artifact and sandbox policy.

API v1 contains only the latest release. It does not provide release history. The AppStream ID is
the app's stable identity. A website slug can change without a redirect.

A status of `revoked` means one of the latest release's artifacts appears in the signed revocation
document. AppHub then marks every artifact of that release non-installable, not only the revoked
hash, and the app never reports `current` or `stale` again until its manifest or release changes
under review.

Optional fields are left out when absent. A `null` statistic means AppHub has no measurement, not
that the value is zero. [Sandbox v1](sandbox.md) defines the sandbox fields. The JSON Schema at
`/api/v1/schema.json` is the field-level reference for both summaries and detail records.

### App status

`status` is one of:

| Status        | Meaning                                                                      |
| ------------- | ---------------------------------------------------------------------------- |
| `current`     | Metadata and releases refreshed within their limits.                         |
| `stale`       | A metadata or release refresh exceeded its limit.                            |
| `unavailable` | The release source repeatedly returned not-found.                            |
| `quarantined` | Metadata or release validation failed an integrity check.                    |
| `revoked`     | An artifact of the latest release appears in the signed revocation document. |

See [Refresh failures and freshness](workflows.md#refresh-failures-and-freshness) for the thresholds
and incident behavior. A detail artifact has `installable: true` only when it has recorded
inspection evidence, the app status is `current` or `stale`, and the artifact hash is not revoked.

### Detail fields

The detail record adds descriptions, translations, screenshots, links, and rating fields, plus the
`sandbox` policy, `origin` evidence, `submittedBy`, `provenance`, `statistics` with refresh state,
and `latestRelease.artifacts` with inspection evidence, checksum evidence, signature URLs, and
`capabilities`. Refresh state records `lastAttemptAt`, `lastSuccessAt` when present, and an optional
`incident` with its category and consecutive failure count. `/api/v1/meta.json` counts incidents
with camelCase keys matching those categories.

## Categories and architectures

The category and architecture indexes contain IDs, app counts, and resource URLs. Their detail
endpoints are paginated app summaries. An app belongs to an architecture when its latest release has
a download for that architecture.

## Validation and limits

Every generated response is checked against the API schema. Size limits are:

- Collection page: 128 KiB
- Application detail: 128 KiB
- Metadata: 16 KiB
- JSON Schema: 512 KiB
- Search index manifest: 16 KiB
- Search index shard: 256 KiB

The public API schema is separate from the internal catalog schema. Catalog changes cannot change
API v1 by accident. Sandbox v1 is shared with the catalog and accepts folder paths as filesystem
locations. A different sandbox contract needs a new sandbox schema and API version.

## Reuse

The API code and schema use AppHub's AGPL license. Responses contain metadata and media that keep
their original rights and licenses. See [Catalog](catalog.md) for details.
