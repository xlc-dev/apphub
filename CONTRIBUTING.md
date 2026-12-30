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
- [Sandbox policies](docs/sandbox.md) for the host access a manifest may request.
- [Versioning](docs/versioning.md) for published contracts and sandbox versions.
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

API versions are registered data, not separate route trees. `src/lib/api/index.ts` owns the registry
and the single static JSON router at `src/pages/api/[...path].json.ts`. A version module exports an
`ApiVersion` with its version name, a `paths()` function returning every version-relative path, and
a `resolve(path)` function returning one response body.

Keep `paths()` path-only. The build calls it once and keeps the resulting path list, while
`resolve()` runs per rendered resource. Building response bodies in `paths()` would hold every API
response in memory at the same time and does not scale.

To add a version:

1. Add `src/lib/api/v<N>.ts` with an `ApiVersion` created by `createApiVersion`, passing the version
   name, its published sandbox schema, and `createApiResources` or a custom resource projection when
   the resource shape differs.
2. Add it to `apiVersions` in `src/lib/api/index.ts`.

The shared API schema factory builds each version's wire schemas and JSON Schema from the catalog
schema and sandbox schema. The API validator reads the same registry, so no validation list or schema
copy is maintained separately. The router generates every `/api/v<N>/...` file at build time, so no
endpoint files are added or changed. Each version name must match `v<N>` and each returned path must
be relative, unique, and free of empty, `.`, or `..` segments. Existing versions stay in the registry
and keep their output until they are retired.

### Versioned outputs

Source manifests are internal build inputs. Published clients consume versioned API resources and
signed TUF catalog targets. [Versioning](docs/versioning.md) defines the published contracts and how
they fit together. Each sandbox version lives in `pipeline/sandbox-v<N>.ts` and exports a module
with its schema, manifest schema, payload parser, and summary projection. Simple new top-level
fields are summarized automatically and flow into app permission cards, catalog filters, and search
indexes. Register the module in `sandboxVersions` in `pipeline/sandbox.ts`. API versions are
registered in `src/lib/api/index.ts`.
Signed catalog targets
are registered in `pipeline/tuf/catalogs.ts`. That registry drives generation, signing, validation,
and static serving.

Published versions are immutable while they are published. Adding a field or enum value, changing
optionality, or changing a field's meaning requires a new API, catalog, or sandbox version through
the matching registry. A version can be retired as a whole once no app uses it and clients have
migrated. [Versioning](docs/versioning.md#retiring-versions) describes the retirement steps.
`tests/published-contracts.test.ts` pins field names, required fields, enums, and sample payloads for
every published version. Update it only when adding a new version or retiring an old one. Security
fixes that only change published status, revocation, or availability data keep the existing schema.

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
