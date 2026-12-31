<p align="center">
  <img src="public/logo.svg" alt="AppHub logo" width="100">
</p>

<h1 align="center">AppHub</h1>

<p align="center">
  The Universal AppImage Store.
</p>

<p align="center">
  Discover AppImages and download them directly from their release sources.
</p>

---

AppHub is a static storefront for AppImages. It brings releases, permissions, source details, and
download information together without rehosting the apps. The site and unsigned JSON API are
discovery interfaces. Installation authority comes from the signed TUF catalog and revocation
document.

## Features

- Browse and filter AppImages by category, architecture, license, compatibility, interface,
  permissions, and display server.
- Discover new apps, recently updated releases, and download trends.
- Check the publisher, required permissions, file size, and SHA-256 before installing.
- Download the right architecture directly from its release source.
- Install through any `appimg://` compatible client.
- Search the catalog locally from a static site with no backend server.
- Build another installer or storefront with the versioned JSON API.

Installing clients must follow the [signed client contract](docs/clients.md). The website and
unsigned API remain available to any read-only catalog consumer.

## Quick start

The deployed site is at <https://xlc-dev.github.io/apphub/>. Local development requires Node.js
22.23.4 or newer and pnpm.

```sh
pnpm install
pnpm dev
```

See [Contributing](CONTRIBUTING.md) for validation, repository layout, and development rules.

## Documentation

- [Contributing](CONTRIBUTING.md)
- [Application policy](docs/app-policy.md)
- [Catalog](docs/catalog.md)
- [Admission and provenance](docs/admission.md)
- [API](docs/api.md)
- [Versioning](docs/versioning.md)
- [Sandbox policies](docs/sandbox.md)
- [Client integration](docs/clients.md)
- [Catalog signing](docs/signing.md)
- [Security](docs/security.md)
- [Workflows](docs/workflows.md)
- [Security policy](SECURITY.md)

## License

AppHub's source code, including the API implementation and schemas, is licensed under the
[GNU Affero General Public License, version 3 or later](LICENSE). Catalog content is not covered by
that license, including when delivered through the API. Individual materials remain subject to the
rights and licenses of their respective sources.

The AppHub name and logo are not licensed for use as the identity of another project or service.
Application names and trademarks remain the property of their respective owners.
