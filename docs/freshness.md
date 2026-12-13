# Refresh failures and freshness

AppHub keeps serving the last generated data that passed validation. Committed generated JSON is the
last-known-good catalog state; its media hashes resolve to immutable GitHub Release assets.

## Refresh units

Each app refreshes independently. Metadata, releases, download totals, and repository stars also
refresh separately. One failed source does not block unrelated data.

Each refreshable unit records `lastAttemptAt`, `lastSuccessAt`, and, after a failure, an incident
category and consecutive-failure count. `lastSuccessAt` is omitted until the unit first succeeds.
Freshness is derived from `lastSuccessAt`:

- Releases become stale after 3 days.
- Download totals and repository stars become stale after 7 days.
- Metadata and media become stale after 30 days.

Incident categories are `network`, `rate-limit`, `not-found`, `invalid-data`, and `integrity`.
Temporary failures are retried before AppHub keeps the previous value.

Scheduled jobs avoid refreshing data before it is due. Failed data is retried sooner. Manual jobs
can force a full refresh. AppHub limits simultaneous requests, and a rate-limited provider is paused
without blocking other providers.

## Failure behavior

New apps and source changes must be downloaded and validated before they enter the catalog.
Scheduled refreshes for existing apps keep the last-known-good data when a source fails.

Ordinary outages and invalid responses do not remove an app. An integrity or provider-identity
change quarantines the affected app and pauses its downloads. A changed provider identity is
reported as an integrity incident, which is why it quarantines. Three consecutive `not-found`
release failures mark downloads unavailable. Neither state deletes the listing automatically. A
source change or removal requires a reviewed pull request.

The API exposes app status, refresh records, and summary counts.

Refresh jobs finish and validate new data before replacing the generated catalog. The website and
API are built from one complete snapshot.

## Human intervention

Temporary network, rate-limit, and invalid-data failures need no immediate action. They remain in
the refresh report while AppHub keeps the previous value.

A maintainer reviews quarantined, unavailable, and repeatedly failing apps through the catalog
maintenance issue. The workflow updates that issue on every refresh run and closes it only when no
actionable condition remains. It comments when the actionable set changes, such as a new problem, a
recovery, or a new incident category, and stays silent while only a failure count grows.

Integrity, identity, ownership, source, and removal decisions always need a reviewed catalog change.
The maintenance workflow never makes those changes itself.
