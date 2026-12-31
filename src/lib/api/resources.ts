import { facetResourcePath } from "#lib/catalog/facets";
import { getCatalogApps, getCatalogSnapshotTime, getDownloadHistory } from "#lib/catalog/loader";
import type { CatalogAppResource, CatalogAppSummary } from "#lib/catalog/model";
import {
  type CatalogFilter,
  getArchitecture,
  getArchitectures,
  getCategories,
  getCategory,
} from "#lib/catalog/queries";
import { sitePath } from "#lib/site/paths";
import { developerUrl } from "#pipeline/developer";
import { latestDownloadDate } from "#pipeline/downloads";
import { type RefreshState, isStale, staleAfterDays } from "#pipeline/refresh";
import type { SandboxPolicy } from "#pipeline/sandbox";

interface ApiResourceOptions<TSandbox> {
  basePath: string;
  filter?: CatalogFilter;
  projectSandbox: (policy: SandboxPolicy) => TSandbox;
}

export function createApiResources<TSandbox>({
  basePath,
  filter,
  projectSandbox,
}: ApiResourceOptions<TSandbox>) {
  const includes: CatalogFilter = filter ?? (() => true);

  function apiAppSummary(app: CatalogAppSummary) {
    return {
      id: app.id,
      slug: app.slug,
      name: app.name,
      summary: app.summary,
      projectLicense: app.projectLicense,
      addedAt: app.addedAt,
      categories: app.categories,
      icon: app.icon,
      status: app.status,
      origin: app.origin,
      statistics: app.statistics,
      latestRelease: app.latestRelease,
      url: sitePath(`${basePath}/apps/${app.id}.json`),
      webUrl: sitePath(`/apps/${app.slug}/`),
    };
  }

  function apiAppResource(app: CatalogAppResource) {
    return {
      id: app.id,
      slug: app.slug,
      name: app.name,
      summary: app.summary,
      description: app.description,
      projectLicense: app.projectLicense,
      developer: {
        name: app.developer.name,
        url: app.developer.url ?? developerUrl(app.repository, app.homepage),
      },
      submittedBy: app.submittedBy,
      homepage: app.homepage,
      repository: app.repository,
      links: app.links,
      contentRating: app.contentRating,
      keywords: app.keywords,
      categories: app.categories,
      mimeTypes: app.mimeTypes,
      addedAt: app.addedAt,
      origin: app.origin,
      icon: app.icon,
      screenshots: app.screenshots,
      sandbox: projectSandbox(app.sandbox),
      status: app.status,
      provenance: app.provenance,
      statistics: app.statistics,
      latestRelease: app.releases[0]
        ? {
            ...app.releases[0],
            artifacts: app.releases[0].artifacts.map((artifact) => ({
              ...artifact,
              capabilities: artifact.capabilities ?? {
                fuse: false,
                zsync: false,
                anylinux: false,
              },
            })),
          }
        : null,
      url: sitePath(`${basePath}/apps/${app.id}.json`),
      webUrl: sitePath(`/apps/${app.slug}/`),
    };
  }

  async function getApiApp(id: string) {
    const app = (await getCatalogApps()).find((entry) => entry.id === id && includes(entry));

    return app ? apiAppResource(app) : undefined;
  }

  async function getApiCategories() {
    return (await getCategories(includes)).map((category) => ({
      id: category.id,
      name: category.name,
      slug: category.slug,
      count: category.count,
      url: sitePath(facetResourcePath("category", category.id, basePath)),
      webUrl: sitePath(`/categories/${category.slug}/`),
    }));
  }

  async function getApiCategory(id: string) {
    const category = await getCategory(id, includes);

    if (!category) {
      return undefined;
    }

    return {
      id: category.id,
      name: category.name,
      slug: category.slug,
      count: category.count,
      url: sitePath(facetResourcePath("category", category.id, basePath)),
      webUrl: sitePath(`/categories/${category.slug}/`),
      apps: category.apps.map(apiAppSummary),
    };
  }

  async function getApiArchitectures() {
    return (await getArchitectures(includes)).map((architecture) => ({
      id: architecture.id,
      count: architecture.count,
      url: sitePath(facetResourcePath("architecture", architecture.id, basePath)),
    }));
  }

  async function getApiArchitecture(id: string) {
    const architecture = await getArchitecture(id, includes);

    if (!architecture) {
      return undefined;
    }

    return {
      id: architecture.id,
      count: architecture.count,
      url: sitePath(facetResourcePath("architecture", architecture.id, basePath)),
      apps: architecture.apps.map(apiAppSummary),
    };
  }

  async function getApiMetadata() {
    const [apps, categories, architectures, history] = await Promise.all([
      getCatalogApps().then((items) => items.filter(includes)),
      getCategories(includes),
      getArchitectures(includes),
      getDownloadHistory(),
    ]);

    const statuses = {
      current: 0,
      stale: 0,
      unavailable: 0,
      quarantined: 0,
      revoked: 0,
    };
    const incidents = { network: 0, rateLimit: 0, notFound: 0, invalidData: 0, integrity: 0 };
    let staleResources = 0;

    const addRefresh = (state: RefreshState | undefined, days: number) => {
      if (!state) {
        return;
      }

      if (isStale(state, days, getCatalogSnapshotTime())) {
        staleResources++;
      }

      const category = state.incident?.category;

      if (category === "network") {
        incidents.network++;
      }
      if (category === "rate-limit") {
        incidents.rateLimit++;
      }
      if (category === "not-found") {
        incidents.notFound++;
      }
      if (category === "invalid-data") {
        incidents.invalidData++;
      }
      if (category === "integrity") {
        incidents.integrity++;
      }
    };

    for (const app of apps) {
      statuses[app.status]++;
      addRefresh(app.provenance.refresh.metadata, staleAfterDays.metadata);
      addRefresh(app.provenance.refresh.releases, staleAfterDays.releases);
      addRefresh(app.statistics.refresh.downloads, staleAfterDays.statistics);
      addRefresh(app.statistics.refresh.stars, staleAfterDays.statistics);
    }

    return {
      freshness: {
        downloadsUpdatedAt: latestDownloadDate(history),
        staleResources,
        statuses,
        incidents,
      },
      counts: {
        apps: apps.length,
        categories: categories.length,
        architectures: architectures.length,
      },
    };
  }

  return {
    filter: includes,
    apiAppSummary,
    getApiApp,
    getApiCategories,
    getApiCategory,
    getApiArchitectures,
    getApiArchitecture,
    getApiMetadata,
  };
}
