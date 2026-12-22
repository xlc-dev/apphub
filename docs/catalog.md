# Catalog

Each application has one reviewed manifest:

```text
apps/example-app.json
```

See [Admission and provenance](admission.md) for the boundary between a visible listing and an
installable release. See [Catalog signing](signing.md) for key setup, publication, rotation, and
emergency revocation.

Copy the [application template](app.template.json) to `apps/<slug>.json`. Use a lowercase slug with
words separated by hyphens. An app submission should change only this file.

## Fill in the template

The template uses Flathub and GitHub by default. Change these fields:

1. Set `appstream.id` to the application's AppStream ID from Flathub. If the application is not on
   Flathub, use one of the alternative AppStream sources described below.
2. Set `addedAt` to the date the listing is added to AppHub, formatted as `YYYY-MM-DD`.
3. Set `origin.type` to `third-party` unless the upstream project publishes or endorses the exact
   AppImage source. Upstream entries need an evidence URL.
4. Set `releaseSource.repository` to the repository that publishes the AppImage, formatted as
   `owner/repository`. Change the release source when it uses GitLab, Codeberg, or a release feed.
5. Describe the minimum host access the application needs under `sandbox`.

An `upstream` origin records the reviewed evidence method and URL:

```json
{
  "origin": {
    "type": "upstream",
    "evidence": {
      "method": "upstream-repository",
      "url": "https://github.com/owner/appimage-repository"
    }
  }
}
```

`upstream-repository` evidence must point inside the configured release repository. `upstream-link`
evidence points to a project-controlled page that links to the AppImage.

The template denies all host access and isolates the app's processes. Grant only what the app needs.

Do not add optional fields unless they apply:

- `assets` overrides automatic AppImage architecture detection when filenames are ambiguous.
- `releaseSource.tags` limits a GitHub, GitLab, or Codeberg source to one release channel.
- `submittedBy` records the person who submitted the listing, as `{ "name": "...", "url": "..." }`.
  The name is required and the URL is optional. It is shown as “Published by” attribution, not a
  trust statement.

The generator gets names, descriptions, links, media, releases, and checksums from the configured
sources. Do not add generated data to the pull request. Unknown fields are rejected and URLs must use
HTTPS.

CI writes generated app data and media under `.generated/`. Production commits the compact
last-known-good JSON state so builds do not need application sources. Generated media is ignored by
Git and published separately to bounded media GitHub Releases: `media` is the first shard, and
`media-2`, `media-3`, and so on are added as needed to stay below GitHub's 1,000-asset release
limit. After a successful production deployment, release assets that are no longer referenced by the
committed media map and are older than 24 hours are removed. Contributor pull requests must not
change generated state. Preview builds serve media that is not published yet from the build output
under `/media/<sha256>.webp`, so preview API resources keep the same URL lengths as production.

## Stored data

- `apps/*.json` contains reviewed source settings.
- `.generated/` contains the last-known-good catalog, media references, history, and statistics.
- `.generated/media/` is temporary refresh output awaiting publication to the media GitHub Release
  shards.
- `dist/`, `.astro/`, and installed dependencies are disposable.

`.generated/snapshot.json` identifies the complete catalog snapshot. Its revision changes only when
catalog data changes. If generated JSON is lost, restore it from Git. Published media is restored
from its content-addressed GitHub Release URL. Regenerating from current sources cannot recreate
data that has disappeared upstream.

## Generated information

The generator gets the following from AppStream:

- ID, name, summary, description, project license, developer, and project links.
- Categories, keywords, and MIME types.
- Content rating and warnings when the source provides them.
- Icon and screenshot sources and captions.

English is the default locale. Other locales store only text that differs from English. Localized
text falls back from the exact locale to its language and then to the default AppStream value.

Descriptions preserve AppStream paragraphs, ordered and unordered lists, emphasis, and code as
structured data. Unsupported description markup fails the build.

Images are downloaded, checked, converted to WebP, and staged under `.generated/media/` by their
SHA-256. Production uses content-addressed URLs under permanent media GitHub Releases instead of
loading images from upstream or putting generated media in Git or the Pages artifact. Local builds
use the same Release URLs and therefore require network access and the committed
`.generated/media-map.json`. AppHub keeps icons at no more than 256 by 256 pixels and up to five
screenshots fitted within 1280 by 800 pixels.

Catalog content keeps the rights of its sources and is not covered by AppHub's source-code license,
including when delivered through the API. Mirroring media for an application listing grants no
additional rights to that media. See the [license](../README.md#license).

To request a correction or removal, open an issue naming the app, the image, the reason, and an
authoritative replacement when one exists. See the [application policy](app-policy.md) for
eligibility and delisting rules.

The generator also finds the latest release and records the size and SHA-256 of each AppImage. The
files remain hosted by their release source. Release notes come from the release body on GitHub and
Codeberg, the description on GitLab, and `notes` in a release feed. They are normalized to plain
text, capped at 4000 characters, and stored with the release. The catalog keeps only the latest
release, so earlier notes are not retained.

Run the same generation step without building the site with:

```sh
pnpm run generate-catalog
```

Pass one or more application slugs to refresh only those entries:

```sh
pnpm run generate-catalog -- example-app
```

## AppStream sources

The normal source is Flathub:

```json
{
  "type": "flathub",
  "id": "org.example.App"
}
```

An application that is not on Flathub may point to its standalone upstream MetaInfo XML. AppHub uses
remote HTTPS icons and screenshots from the XML when available. The document must use AppStream 1.0
conventions, including `developer/name` and `provides/mediatype` elements and `xml:lang` attributes.
Add explicit media only for package-local icons or missing screenshots:

```json
{
  "type": "url",
  "id": "org.example.App",
  "url": "https://example.org/org.example.App.metainfo.xml",
  "media": {
    "icon": "https://example.org/icon.png",
    "screenshots": [
      {
        "caption": "Main window",
        "source": "https://example.org/screenshot.png"
      }
    ]
  }
}
```

Use `manual` only when upstream publishes no AppStream metadata:

```json
{
  "type": "manual",
  "metadata": {
    "id": "org.example.App",
    "name": "Example",
    "summary": "Do something useful",
    "description": [
      {
        "type": "paragraph",
        "content": [{ "type": "text", "value": "A longer application description." }]
      }
    ],
    "projectLicense": "GPL-3.0-or-later",
    "developer": { "name": "Example developers" },
    "homepage": "https://example.org",
    "categories": ["Utility"]
  },
  "media": {
    "icon": "https://example.org/icon.png",
    "screenshots": [
      {
        "caption": "Main window",
        "source": "https://example.org/screenshot.png"
      }
    ]
  }
}
```

Optional fields are `repository`, `links`, `contentRating`, `keywords`, `mimeTypes`, and
`translations`.

Direct MetaInfo sources must describe one `desktop-application`, match the configured application
ID, and use a redistributable AppStream metadata license. Collection catalogs and compressed indexes
are not application submission sources.

## Release sources

Supported sources are `github`, `gitlab`, `codeberg`, and `feed`. The build uses the newest stable
release.

Repositories that publish several release channels from one repository can name the tags that carry
the AppImage:

```json
{
  "type": "github",
  "repository": "bitwarden/clients",
  "tags": "desktop-v*"
}
```

`tags` is an optional glob over release tag names. It is applied before the newest stable release is
chosen, so tags from other channels are ignored. `*` and `?` are the only wildcards, and the pattern
matches tag names only. The recorded version keeps the tag as published, including any prefix.

Automatic architecture detection uses AppImage filenames. When no filename names x86_64, a single
AppImage without any architecture in its name is used as x86_64, and its ELF header must match. Add
`assets` only when those names are ambiguous:

```json
{
  "assets": {
    "x86_64": "Example-*-x86_64.AppImage",
    "aarch64": "Example-*-aarch64.AppImage"
  }
}
```

Patterns match filenames only and must end in `.AppImage`.

A release feed source names the feed URL in the manifest:

```json
{
  "releaseSource": {
    "type": "feed",
    "url": "https://example.org/releases.json"
  }
}
```

The document at that URL exposes a `releases` array:

```json
{
  "releases": [
    {
      "version": "1.2.3",
      "publishedAt": "2026-08-27T12:00:00Z",
      "page": "https://example.org/releases/1.2.3",
      "artifacts": [
        {
          "architecture": "x86_64",
          "name": "Example-1.2.3-x86_64.AppImage",
          "url": "https://example.org/releases/Example-1.2.3-x86_64.AppImage",
          "size": 12345678,
          "sha256": "0000000000000000000000000000000000000000000000000000000000000000"
        }
      ]
    }
  ]
}
```

`version`, `publishedAt`, `page`, and at least one artifact are required. Each artifact requires an
`architecture`, filename, HTTPS URL, and byte size. `sha256` and `signatures` are optional. AppHub
calculates its own SHA-256 when it first observes an artifact, and a published SHA-256 must match.
Signatures are retained as upstream evidence but are not verified by AppHub.

Remote sources must pass the request checks in [Security](security.md). GitHub's own hosts are
exempt because hosted runners route them through a loopback egress proxy, and the endpoint is
authenticated by its TLS certificate. A release can have at most ten files. Each file is limited to
2 GiB and a release to 4 GiB.

## Sandbox policy

The sandbox policy lists the host access an app needs. AppHub publishes it, while installers and
runtimes enforce it. Start with the denied defaults in the template and grant only required access.
Filesystem rules name one of the XDG locations or a `~/` home-relative or absolute folder path. See
[Sandbox v1](sandbox.md) for every field and the runtime rules.

## Listing identity

The AppStream ID identifies the app. The manifest filename is its current website slug. Before
AppHub 1.0, renamed or removed slugs do not leave redirects. See
[Admission and provenance](admission.md) for origin, evidence, and recorded provenance.

## Removing an application

Delete `apps/<slug>.json` in a reviewed pull request and do not edit `.generated/` by hand. See
[Application policy](app-policy.md) for eligibility, review, media pruning, and incident handling.
