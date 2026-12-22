# Application policy

AppHub accepts free and proprietary applications and both upstream and third-party AppImage builds.
The catalog is meant to stay healthy and useful, not to endorse a particular license model or build
arrangement.

This policy covers whether an application may be listed. [Admission and provenance](admission.md)
covers how a release becomes installable and what AppHub records about its sources. Listing an
application is not a safety audit.

## Eligibility

An application may be listed when all of the following are true:

- It is a real, working application distributed as an AppImage.
- The latest stable release from the configured source contains at least one AppImage that matches a
  declared architecture and passes artifact inspection.
- Its AppStream metadata comes from Flathub, an upstream MetaInfo document, or the reviewed manual
  fallback, and its icon and one to five screenshots are live and usable.
- Its AppStream ID and slug are not already used by another listing.
- Its release source is a supported provider, resolves over public HTTPS, and remains available.
- Its sandbox policy grants only the host access the application needs.
- An `upstream` origin claim includes reviewed evidence.
- The project is maintained. The latest stable release was published within the previous 12 months
  and the release source is still active.

Proprietary applications and third-party builds are eligible under the same rules. AppHub does not
reject an application because of its license, category, or whether a third party built the AppImage.
Origin must still be recorded accurately.

## Maintenance

The publication date of the latest stable release is the maintenance signal AppHub records for every
release source. A listing with no stable release in the previous 12 months is considered abandoned.

A listing is also unhealthy when:

- the latest release has no working AppImage for any declared architecture;
- the release source, upstream repository, or project is archived, deleted, private, or otherwise
  unavailable;
- metadata, media, or release generation fails repeatedly;
- refresh failures remain unresolved through a review cycle after temporary retries; or
- provenance checks fail because a source or provider identity changed.

Temporary network, rate-limit, and provider errors are not abandonment. They keep the last-known-good
data while retries continue.

## Review

New listings are reviewed in their manifest pull request against this policy. Maintainers also
review the catalog maintenance issue and release ages periodically.

The AnyLinux sync workflow proposes removal in its rolling pull request when an existing GitHub
release source is missing, archived, disabled, or has not been pushed to within 12 months, or when
its latest stable release is older than 12 months. The deletion enters the catalog only after that
reviewed pull request is merged. Transient API, network, or provider errors never propose removal,
and a single missed release cycle does not delete a working listing.

## Removal

To delist an application, delete `apps/<slug>.json` in a reviewed pull request. The next catalog
generation removes the app's generated directory, prunes media no other listing uses, and writes a
new snapshot. The website and API drop the listing. There is no redirect from the old slug.

Delisting is the normal removal path for abandoned, unhealthy, or unwanted listings. It does not
revoke published artifact hashes. A client with unexpired cached catalog metadata may still see the
old listing until that metadata expires. That is acceptable when the app is abandoned or unhealthy:
it is gone from AppHub, but its old files are not treated as a safety hazard.

Do not edit `.generated/` to remove an application.

## Malicious or compromised artifacts

AppHub does not scan or monitor AppImages for malware or compromise. An incident starts from a
report by a user, security researcher, or upstream project, or from a release integrity failure. The
absence of a report does not mean an artifact is safe.

Report a suspected malicious, deceptive, or compromised listing through the private vulnerability
reporting process in [SECURITY.md](../SECURITY.md). Only repository maintainers can see that report.
Maintainers handle it privately first.

1. Identify the affected release and SHA-256 from the catalog or generated release state. Do not
   download or execute the artifact to investigate it.
2. A maintainer runs the `Revoke AppImage` workflow for each affected published SHA-256 with a short
   public reason that does not expose sensitive report details. Only repository maintainers with
   access to the protected `catalog-revocation` environment can run it. The workflow signs and
   publishes a new revocation document, and the deployment marks the app `revoked` and every
   artifact of its latest release non-installable.
3. A maintainer opens a reviewed pull request deleting `apps/<slug>.json` so the listing is removed
   from the catalog on the next generation.

Revocation is a safety block, not a substitute for delisting. It is permanent, applies to the app's
latest release including architectures whose hashes were not revoked directly, and has no
un-revoke path. Use it only for malicious, deceptive, compromised, or legally blocked artifacts, and
delist the listing as well.

Use delisting alone for abandonment, temporary outages, and ordinary catalog cleanup. Delisting
without revocation leaves the cached-metadata window open, which is acceptable without a safety
concern. When an artifact must be blocked immediately, the signed revocation document is the control
clients check before installing.
