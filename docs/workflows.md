# GitHub Actions workflows

GitHub Actions validates pull requests, refreshes the catalog, and deploys the website. Every
JavaScript job uses Node.js and pnpm with the committed lockfile.

## Continuous integration

The `CI` workflow runs for pull requests and for merge queue groups. A newer pull request run
cancels an older run for the same pull request. Merge queue runs are never cancelled, because a
cancelled group reports a failed required check and removes its pull requests from the queue.

Pull requests merge through the merge queue. The queue builds each group against the latest `main`
and the pull requests ahead of it, so authors never update their branch or wait for a second run
before merging. Enabling it requires the `validate` check to be required and the
`Require merge queue` branch protection setting to be on. The workflow must keep its `merge_group`
trigger, and it derives the comparison base from `merge_group.base_sha` or `pull_request.base.sha`.

The workflow:

1. Rejects contributor changes under `.generated/`.
2. Generates changed apps, or the full catalog when shared generation code changes.
3. Checks formatting and linting, and runs the test suite with Node.js.
4. Runs Astro and TypeScript diagnostics.
5. Builds the static site at its production `/apphub` path from the generated catalog.
6. Validates the catalog and built website.

The job has read-only repository access. It never commits generated pull-request data.

Remote data must pass the checks in [Security](security.md). Pull-request generation receives no
GitHub API token.

## Catalog refresh and production deployment

The `Refresh catalog` workflow runs daily and can be started manually. It deterministically plans
batches of at most 50 applications and runs at most 12 unprivileged workers concurrently. A
credentialed finalizer requires every planned result, validates the complete merged state, retains
last-known-good data for isolated source failures, and publishes only a complete snapshot.

The `Deploy GitHub Pages` workflow runs after source pushes. A catalog refresh builds and uploads
the changed site from its validated finalizer workspace, then deploys it in a dependent job. A
refresh does not finish successfully unless its changed catalog is built, validated, uploaded, and
deployed successfully.

After a source push, Pages refreshes changed apps before deployment. Shared generator changes
refresh the full catalog. Daily refresh jobs update every due resource and statistics. Manual
refreshes force all application resources through the batch pipeline.

Download totals never decrease. AppHub keeps the latest 40 daily snapshots for rankings. AppHub
limits simultaneous requests and reuses unchanged responses when possible. A failed source keeps its
previous value without blocking other providers.

Each refresh writes a summary and a JSON report. The report is kept as a workflow artifact for 30
days and is not committed. The workflow locates its catalog maintenance issue by a fixed marker and
the `catalog-maintenance` label, so an unrelated issue with the same title is never modified. Daily
runs update the issue body without commenting. A stable fingerprint creates a comment only when the
actionable set or its severity changes, including new, recovered, escalated, quarantined,
unavailable, and revoked items. After 100 change comments, automation closes the issue and links it
to a new successor. It closes the active issue after all actionable conditions recover.

Catalog incidents do not fail an otherwise safe deployment. Failure to refresh, validate, deploy, or
update the maintenance issue does fail the workflow.

The workflow assigns every active maintenance issue to `xlc-dev` so GitHub sends a notification and
keeps the incident in that account's assigned-issues queue. The `MAINTENANCE_ASSIGNEE` repository
Actions variable can select a different maintainer without changing the workflow.

The refresh workflow creates at most one generated-state commit. Generated media is ignored and is
never added to that commit. Pages uploads production directly as a GitHub Pages artifact.

Generated media is published to bounded permanent GitHub Releases. The `media` release is the first
shard. `media-2`, `media-3`, and so on are created only when existing shards reach GitHub's
1,000-asset release limit. Media files use content-addressed `<sha256>.webp` names and are appended
to their assigned shard. Repository release immutability must be disabled so later publications can
append to releases. Before writing the committed `media-map.json`, the publisher uploads every
active file missing from its assigned shard using local bytes and verifies GitHub's reported size
and SHA-256 digest. It rechecks local bytes, rejects mapping collisions, and never replaces a
published asset. Existing mappings keep their shard tag. An unmapped file reuses an identical asset
already present in a shard, otherwise it fills available shard capacity or the next shard is
created. Active files already present in a shard are reused without local bytes. Any other missing
file fails publication.

After a successful production deployment, cleanup removes media release assets that are not mapped
to their shard and were created more than 24 hours earlier. The delay keeps in-flight uploads,
failed-deployment recovery, and cached previous pages working. Cleanup leaves shard releases in
place for reuse and never deletes mapped assets.

Actions artifacts remain temporary worker inputs and audit reports. They are not durable catalog
storage. Production publishes media before building. Every site build, including a local build,
resolves media from the committed map and GitHub Release URLs.

The publication GitHub App needs repository `Contents: write` access to upload media and delete
unreferenced release assets during cleanup.

Production uses `/apphub` as its base path. The deployed site contains only static HTML, JSON,
JavaScript, styles, and catalog assets. It has no runtime server or database.

## Refresh failures and freshness

Each app refreshes independently. Metadata, releases, download totals, and repository stars also
refresh separately. Each refreshable unit records `lastAttemptAt`, `lastSuccessAt`, and, after a
failure, an incident category and consecutive-failure count. `lastSuccessAt` is omitted until the
unit first succeeds.

Releases become stale after 3 days, download totals and repository stars after 7 days, and metadata
and media after 30 days. Incident categories are `network`, `rate-limit`, `not-found`, `invalid-data`,
and `integrity`. Temporary failures are retried before AppHub keeps the previous value. Scheduled
jobs avoid refreshing data before it is due, failed data is retried sooner, and a rate-limited
provider is paused without blocking other providers.

New apps and source changes must be downloaded and validated before they enter the catalog.
Ordinary outages and invalid responses keep the last-known-good data and do not remove an app. An
integrity or provider-identity change quarantines the affected app and pauses its downloads. Three
consecutive `not-found` release failures mark downloads unavailable. Neither state deletes the
listing automatically.

The API exposes app status, refresh records, and summary counts. A source change or removal requires
a reviewed pull request. Integrity, identity, ownership, source, and removal decisions always need a
reviewed catalog change. The maintenance workflow never makes those changes itself.

## AnyLinux metadata sync

The `Sync AnyLinux applications` workflow runs daily and on manual dispatch. It copies manifests
from the reviewed [AnyLinux Metadata](https://github.com/pkgforge-dev/Anylinux-Metadata) catalog for
applications listed in [AnyLinux AppImages](https://github.com/pkgforge-dev/Anylinux-AppImages).

New applications are added, and manifests that already exist are replaced when the reviewed copy
differs, so sandbox rules, release sources, media, and optional fields follow upstream instead of
drifting. A manifest identical to its reviewed copy is skipped as up to date, and an application
absent from reviewed metadata is reported and left untouched.

Existing applications whose GitHub release repository is missing, archived, disabled, or has not
been pushed to within 12 months, or whose latest stable release is older than 12 months, are removed
from `apps/` and listed under removed dead applications in the rolling pull request. Transient API or
network check failures leave existing listings untouched. Removal still enters the catalog only when
that reviewed pull request is merged.

The workflow keeps a single rolling sync branch and pull request, updating them in place on each
run instead of opening another pull request while an earlier one is still open.

The workflow opens a pull request containing only `apps/*.json`. It generates every changed
application before opening the pull request. A generation failure removes a new manifest and restores
the committed version of an updated one, so a dead screenshot, a missing release, or a missing
architecture never reaches review. Deleted manifests for dead applications remain deleted. Generated
state stays out of the commit.

Reviewed manifests are parsed with AppHub's manifest schema, including origin, release source,
sandbox rules, and optional fields. A new listing takes the sync date as `addedAt`, because the
reviewed copy records when the application entered AnyLinux Metadata rather than AppHub, and an
existing listing keeps the date it was originally added. Up-to-date listings are skipped before
remote media and release checks.

The importer checks that each icon and screenshot is live and rejects the AnyLinux placeholder
banner. An application with unusable media is skipped instead of being edited. It also skips
applications whose GitHub release repository is missing, archived, disabled, or has not been pushed
to within 12 months, and applications whose latest stable release is older than 12 months. Duplicate
AppStream IDs and duplicate release repositories are skipped, including collisions among candidates
in the same run. The candidate sync uses the public GitHub token so repository and release metadata
reads are not limited to anonymous API quotas.

Each generation failure is captured in `/tmp/apphub-anylinux-failure.log`, printed in the job log,
and uploaded with the import report. The report records every skipped application and its reason, so
a failed or empty sync is diagnosable from the artifact.

The importer also runs locally:

```sh
pnpm run import-anylinux
pnpm run import-anylinux --write --limit 5
```

Without `--write` it only reports additions, updates, removals, and why other applications are
skipped. The report distinguishes applications that are already up to date, applications absent from
reviewed metadata, applications without a reviewed sandbox policy, applications whose screenshots
are dead or placeholders, applications whose release repository has no stable release, and existing
dead applications that would be removed.

The importer never invents metadata. Applications on Flathub but absent from AnyLinux Metadata are
reported, not guessed, because AppHub requires a reviewed sandbox policy that neither source
publishes for them. Applications whose only screenshot is the AnyLinux placeholder banner are also
reported until a real screenshot exists.

Opening the pull request uses the publication GitHub App so the pull request receives checks. The
app needs `Contents: write` and `Pull requests: write`.

## Signed catalog and revocation

Every production publication signs the catalog chain described in [Catalog signing](signing.md).
Missing keys or failed validation stop publication, and there is no unsigned mode.

The `Revoke AppImage` workflow appends a hash and public reason, signs `trust/revocations.json` with
the restricted revocation key, and calls the Pages workflow. Clients can poll the raw GitHub copy
without waiting for deployment. [Catalog signing](signing.md#revocation) lists the locations and
checks. Application policy covers when to revoke. Catalog signing covers the document format,
expiry, and rotation.

## Deployment inputs and indexing

The deployment sets `SITE_URL` and `BASE_PATH`, and canonical, language, sitemap, and robots URLs
are built from them. The sitemap lists indexable apps and categories only, so later listing pages
and quarantined apps are not indexed. `robots.txt` keeps search crawlers out of the API.
