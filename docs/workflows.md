# GitHub Actions workflows

GitHub Actions validates pull requests, builds previews, refreshes the catalog, and deploys the
website. Every JavaScript job uses Node.js and pnpm with the committed lockfile.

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

## Pull request previews

Pull requests originating from this repository receive a static preview artifact. The preview
workflow:

1. Generates changed apps and builds the pull request at the production base path.
2. Validates the complete static output.
3. Uploads it as a seven-day workflow artifact named with the commit SHA.

Forked pull requests do not receive previews because their remote inputs are untrusted. Preview
artifacts are not deployed or combined with production, so they cannot consume the production Pages
size budget. Production HTML and generated media are never committed to `gh-pages`.

## Catalog refresh and production deployment

The `Refresh catalog` workflow runs daily and can be started manually. It deterministically plans
batches of at most 50 applications and runs at most 12 unprivileged workers concurrently. A
credentialed finalizer requires every planned result, validates the complete merged state, retains
last-known-good data for isolated source failures, and publishes only a complete snapshot.

The `Deploy GitHub Pages` workflow runs after source pushes. A catalog refresh builds and uploads
the changed site from its validated finalizer workspace, then deploys it in a dependent job. A
refresh does not finish successfully unless its changed catalog is built, validated, uploaded, and
deployed successfully.

After a source push, Pages refreshes changed apps before deployment; shared generator changes
refresh the full catalog. Daily refresh jobs update every due resource and statistics. Manual
refreshes force all application resources through the batch pipeline.

Download totals never decrease. AppHub keeps the latest 40 daily snapshots for rankings. AppHub
limits simultaneous requests and reuses unchanged responses when possible. A failed source keeps its
previous value without blocking other providers.

Metadata, releases, downloads, and stars refresh separately for each app. Temporary failures keep
the last-known-good value and record an incident. Manual runs can force a full refresh. New apps and
source changes must still succeed before they are accepted. See
[Refresh failures and freshness](freshness.md) for thresholds, quarantine behavior, and retries.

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
never added to that commit. Pages uploads production directly as a GitHub Pages artifact and never
reads or writes the `gh-pages` branch.

Generated media is published as immutable GitHub Release assets. New media is placed into
content-addressed batches of at most 900 assets under readable sequential tags such as `media-0001`.
Each release remains a draft until every planned asset is present with GitHub's matching SHA-256
digest; publishing then lets GitHub lock the release. The committed `media-map.json` records the
immutable tag for each content hash. The publisher rechecks local bytes, rejects mapping collisions
and unexpected assets, and never replaces a published asset. Release immutability must remain
enabled; publication fails when GitHub does not confirm that setting.

Actions artifacts remain temporary worker inputs and audit reports; they are not durable catalog
storage. Production publishes media before building. Every site build, including a local build,
resolves media from the committed map and immutable Release URLs.

The publication GitHub App needs repository `Contents: write` and `Administration: read` access. The
latter is used only to fail closed unless GitHub confirms that immutable releases are enabled.

Production uses `/apphub` as its base path. The deployed site contains only static HTML, JSON,
JavaScript, styles, and catalog assets. It has no runtime server or database.

## AnyLinux metadata sync

The `Sync AnyLinux applications` workflow runs weekly and on manual dispatch. It copies manifests
from the reviewed [AnyLinux Metadata](https://github.com/pkgforge-dev/Anylinux-Metadata) catalog for
applications listed in [AnyLinux AppImages](https://github.com/pkgforge-dev/Anylinux-AppImages).

New applications are added, and manifests that already exist are replaced when the reviewed copy
differs, so sandbox rules, release sources, media, and optional fields follow upstream instead of
drifting. A manifest identical to its reviewed copy is skipped as up to date, and an application
absent from reviewed metadata is reported and left untouched.

The workflow opens a pull request containing only `apps/*.json`. It generates every changed
application before opening the pull request. A generation failure removes a new manifest and restores
the committed version of an updated one, so a dead screenshot, a missing release, or a missing
architecture never reaches review. Generated state stays out of the commit.

Reviewed manifests are parsed with AppHub's manifest schema, including origin, release source,
sandbox rules, and optional fields. A new listing takes the sync date as `addedAt`, because the
reviewed copy records when the application entered AnyLinux Metadata rather than AppHub, and an
existing listing keeps the date it was originally added. The importer checks that each icon and
screenshot is live and rejects the AnyLinux placeholder banner; an application with unusable media
is skipped instead of being edited.

Each generation failure is captured in `/tmp/apphub-anylinux-failure.log`, printed in the job log,
and uploaded with the import report. The report records every skipped application and its reason, so
a failed or empty sync is diagnosable from the artifact.

The importer also runs locally:

```sh
pnpm run import-anylinux
pnpm run import-anylinux --write --limit 5
```

Without `--write` it only reports additions, updates, and why other applications are skipped. The
report distinguishes applications that are already up to date, applications absent from reviewed
metadata, applications without a reviewed sandbox policy, applications whose screenshots are dead or
placeholders, and applications whose release repository has no stable release.

The importer never invents metadata. Applications on Flathub but absent from AnyLinux Metadata are
reported, not guessed, because AppHub requires a reviewed sandbox policy that neither source
publishes for them. Applications whose only screenshot is the AnyLinux placeholder banner are also
reported until a real screenshot exists.

Opening the pull request uses the publication GitHub App so the pull request receives checks. The
app needs `Contents: write` and `Pull requests: write`; `Administration: read` remains required for
publication.

## Signed catalog and revocation

Every production publication signs the catalog target described in [Catalog signing](signing.md)
with separate online targets, snapshot, and timestamp keys, while the root stays offline. Missing
keys or failed validation stop publication and there is no unsigned mode.

The `Revoke AppImage` workflow only appends a hash and public reason, signs the document with the
restricted `catalog-revocation` key, commits it to `trust/revocations.json`, and then calls the
Pages workflow so the site drops its own download controls for the revoked release. Clients can read
the signed document from the raw GitHub content URL without waiting for that deployment. A monthly
schedule renews the document's expiry.

## Deployment inputs and indexing

The deployment sets `SITE_URL` and `BASE_PATH`, and canonical, language, sitemap, and robots URLs
are built from them. The sitemap lists indexable apps and categories only, so later listing pages
and quarantined apps are not indexed. `robots.txt` keeps search crawlers out of the API.
