import type { CatalogApp } from "@/lib/catalog-model";

type ReleaseSource = CatalogApp["provenance"]["releaseSource"];

interface ReleasePublisher {
  name: string;
  url: string;
}

/**
 * Identifies the account or group that publishes the recorded AppImage release source. Forge
 * sources resolve to the owning account and its profile URL, while feeds fall back to their host.
 * The result describes the release source only; it is not an endorsement or a safety statement.
 */
export function releasePublisher(source: ReleaseSource): ReleasePublisher {
  const url = new URL(source.sourceUrl);
  const host = url.hostname.replace(/^www\./, "");
  const segments = url.pathname.split("/").filter(Boolean);
  let owner = segments[0] ?? "";

  if (source.provider === "gitlab") {
    owner = segments.slice(0, -1).join("/");
  } else if (source.provider === "feed") {
    owner = "";
  }

  if (!owner) {
    return { name: host, url: url.toString() };
  }

  return { name: owner, url: `${url.origin}/${owner}` };
}
