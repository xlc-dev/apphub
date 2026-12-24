import type { CatalogApp } from "@/lib/catalog-model";

type ReleaseSource = CatalogApp["provenance"]["releaseSource"];

interface Publisher {
  name: string;
  url?: string;
}

export function publishedBy(app: {
  submittedBy?: CatalogApp["submittedBy"];
  provenance: { releaseSource: ReleaseSource };
}): Publisher {
  if (app.submittedBy) {
    return app.submittedBy.url
      ? { name: app.submittedBy.name, url: app.submittedBy.url }
      : { name: app.submittedBy.name };
  }

  return releasePublisher(app.provenance.releaseSource);
}

export function releasePublisher(source: ReleaseSource): Publisher {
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
