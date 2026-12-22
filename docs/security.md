# Security

AppHub is a static website and JSON API on GitHub Pages. It has no server, database, accounts, or
sessions.

Its Content Security Policy restricts scripts, styles, fonts, and connections to the deployed site's
own origin, with `object-src 'none'`, `base-uri 'none'`, and `form-action 'self'`. Images may also
come from `blob:` and GitHub media hosts. GitHub controls the HTTP headers, so AppHub ships the
policy as an HTML meta tag. Meta tags cannot enforce header-only rules such as `frame-ancestors`.

The directives and allowed inline-script hashes live in `astro.config.ts` under `security.csp`.
`scripts/validate-security.ts` checks every built page for the policy and rejects `'unsafe-inline'`,
`'unsafe-eval'`, inline style attributes, and inline scripts whose SHA-256 is absent from
`security.csp.scriptDirective.hashes`. It also rejects `set:html` in Astro templates because that
construct bypasses Astro's escaping.

## Remote catalog data

CI downloads metadata, releases, icons, and screenshots named by app manifests. Pull-request jobs
normally refresh only changed apps and receive no GitHub API token.

Every remote request must:

- Use HTTPS without embedded credentials or custom ports.
- Resolve only to public IP addresses.
- Connect only to a validated address.
- Validate every redirect again.
- Remove caller-provided headers after a cross-origin redirect.
- Stay within request, download, and parser limits.

AppImage inspection, origin checks, and their limits are described in
[Admission and provenance](admission.md). A clean inspection does not make an upstream AppImage safe
to run.

Production may authenticate to GitHub after code reaches `main`. Pull-request catalog generation
cannot use those credentials.

These controls protect AppHub's build infrastructure, not the applications it lists.

Report suspected AppHub vulnerabilities through the private process in
[SECURITY.md](../SECURITY.md).
