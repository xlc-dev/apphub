# Contributing

AppHub accepts code, documentation, bug reports, and app listings. Keep each pull request focused on
one change.

## Before contributing

Read the relevant guide before making a change:

- [Application policy](docs/app-policy.md) for which applications may be listed, how maintenance is
  judged, and how listings are removed.
- [Catalog documentation](docs/catalog.md) for application listings, assets, sandbox policies, and
  releases.
- [Admission and provenance](docs/admission.md) for release checks, origin, and recorded provenance.
- [Sandbox v1](docs/sandbox.md) for the host access a manifest may request.
- [API documentation](docs/api.md) for public endpoint behavior and response structures.
- [Client integration](docs/clients.md) before changing anything an installer depends on.
- [Security](docs/security.md) before changing remote fetches or website security controls.
- [Workflow documentation](docs/workflows.md) for validation, catalog maintenance, and deployment.

An app listing is one `apps/<slug>.json` file. Do not submit downloaded metadata, images, releases,
or anything under `.generated/`. CI creates that data from the manifest and deletes generated media
left behind by a push. Start with the [application template](docs/app.template.json), then read the
[catalog guide](docs/catalog.md). When the manifest is ready, open an
[application submission pull request](https://github.com/xlc-dev/apphub/compare/main...HEAD?quick_pull=1)
to use the checklist.

An app listing can record who submitted it in `submittedBy`. Use the contributor's own profile or
homepage and keep the field consistent with the pull request author. It records attribution, not
trust. When it is absent, AppHub falls back to repository history and then the release source owner.

## Development

AppHub runs on Node.js 22.23.4 or newer with pnpm:

```sh
pnpm install
```

The repository is split by purpose:

- `apps/` contains the reviewed application manifests. Each app has one `apps/<slug>.json` file.
- `src/pages/` defines website routes and the router that generates API endpoints.
- `src/components/` contains reusable interface components.
- `src/views/` contains pages shared by multiple routes.
- `src/lib/` contains shared website code grouped by domain: `api/` for versioned API resources
  and schemas, `catalog/` for catalog loading, models, and queries, `search/` for search filters
  and index generation, and `site/` for presentation helpers and static file access.
- `src/client/` contains JavaScript that runs in the browser.
- `pipeline/` validates manifests, fetches application metadata, releases, and media, and generates
  catalog and TUF state.
- `scripts/` contains executable workflow commands grouped into `catalog/`, `media/`, `refresh/`,
  `tuf/`, and `validate/`. Keep reusable catalog logic in `pipeline/` and command-line handling in
  `scripts/`.
- `public/` contains static files copied into the built website.
- `tests/` contains the test suite.
- `docs/` contains project documentation.
- `.generated/` contains CI-generated catalog data. Do not edit or commit it.

Prefer small changes that reuse existing code and dependencies. Add or update tests when behavior
changes.

### API versions

API versions are registered data, not separate route trees. `src/lib/api/index.ts` owns the registry and
the single static JSON router at `src/pages/api/[...path].json.ts`. A version module exports an
`ApiVersion` with its version name, a `paths()` function returning every version-relative path, and
a `resolve(path)` function returning one response body.

Keep `paths()` path-only. The build calls it once and keeps the resulting path list, while
`resolve()` runs per rendered resource. Building response bodies in `paths()` would hold every API
response in memory at the same time and does not scale.

To add a version:

1. Add the wire schemas in `src/lib/api/v<N>-schema.ts`.
2. Map catalog data in `src/lib/api/v<N>-resources.ts` when the resource shape differs.
3. Add `src/lib/api/v<N>.ts` with the version object and its path table.
4. Add it to `apiVersions` in `src/lib/api/index.ts`.

The router generates every `/api/v<N>/...` file at build time, so no endpoint files are added or
changed. Each version name must match `v<N>` and each returned path must be relative, unique, and
free of empty, `.`, or `..` segments. Existing versions stay in the registry and keep their output.

### Sandbox versions

Sandbox policies are versioned modules. `pipeline/sandbox-v1.ts` is the current contract. A new
version adds `pipeline/sandbox-v<N>.ts` and is adopted by the catalog schema and the API version that
publishes it. API v1 keeps importing sandbox v1, so its responses do not change. Existing manifests
need a data migration before the catalog requires the new shape, and the TUF catalog version must be
decided separately because it hashes each policy.

Run the complete validation before submitting a pull request:

```sh
pnpm run validate
```

For focused work, use `pnpm test`, `pnpm run check`, or `pnpm run format:check`. Formatting, import
order, and class sorting belong to oxfmt, while linting belongs to oxlint. Both are configured at the
repository root. Use `pnpm run format` and `pnpm run lint:fix` instead of hand-adjusting output
either tool disagrees with.

## Pull requests

Explain what changed and why. App listing pull requests must contain only the manifest.

Continuous integration runs the complete validation for every pull request.
