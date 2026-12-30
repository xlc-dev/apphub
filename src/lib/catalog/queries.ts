import { z } from "zod";

import { facetItems, matchesFacet } from "#lib/catalog/facets";
import { getCatalogApps, getCatalogSnapshotTime, getDownloadHistory } from "#lib/catalog/loader";
import {
  type CatalogAppResource,
  type CatalogAppSummary,
  type RankingPeriod,
  catalogAppSummarySchema,
  catalogArchitectureDetailsSchema,
  catalogArchitectureSchema,
  catalogCategoryDetailsSchema,
  catalogCategorySchema,
  catalogNewAppsSchema,
  catalogRankingSchema,
  catalogUpdatedAppsSchema,
} from "#lib/catalog/model";
import { newAppWindowDays, newApps } from "#lib/catalog/new-apps";
import { downloadCounts } from "#pipeline/downloads";

export type CatalogFilter = (app: CatalogAppResource) => boolean;

const collator = new Intl.Collator("en");
const rankingDays: Record<RankingPeriod, number | undefined> = {
  week: 7,
  month: 30,
  "all-time": undefined,
};

async function selectedApps(filter?: CatalogFilter) {
  const apps = await getCatalogApps();

  return filter ? apps.filter(filter) : apps;
}

function appSummary(app: CatalogAppResource) {
  const latest = app.releases[0];

  return catalogAppSummarySchema.parse({
    id: app.id,
    slug: app.slug,
    name: app.name,
    summary: app.summary,
    origin: app.origin.type,
    projectLicense: app.projectLicense,
    addedAt: app.addedAt,
    categories: app.categories,
    icon: app.icon,
    statistics: {
      stars: app.statistics.stars,
      downloads: app.statistics.downloads,
    },
    status: app.status,
    latestRelease: latest
      ? {
          version: latest.version,
          publishedAt: latest.publishedAt,
          architectures: latest.artifacts.map(({ architecture }) => architecture),
        }
      : null,
  });
}

export async function getAppSummaries(filter?: CatalogFilter) {
  return (await selectedApps(filter)).map(appSummary);
}

export async function getCategories(filter?: CatalogFilter) {
  return z.array(catalogCategorySchema).parse(facetItems(await selectedApps(filter), "category"));
}

export async function getCategory(id: string, filter?: CatalogFilter) {
  const category = (await getCategories(filter)).find((item) => item.id === id);

  if (!category) {
    return undefined;
  }

  return catalogCategoryDetailsSchema.parse({
    ...category,
    apps: (await selectedApps(filter))
      .filter((app) => matchesFacet(app, "category", category.id))
      .map(appSummary),
  });
}

export async function getNewApps(now = getCatalogSnapshotTime(), filter?: CatalogFilter) {
  return catalogNewAppsSchema.parse({
    windowDays: newAppWindowDays,
    apps: newApps(await selectedApps(filter), now).map(appSummary),
  });
}

export async function getUpdatedApps(filter?: CatalogFilter) {
  const apps = (await selectedApps(filter))
    .filter((app) => app.releases[0])
    .sort(
      (left, right) =>
        Date.parse(right.releases[0]!.publishedAt) - Date.parse(left.releases[0]!.publishedAt) ||
        collator.compare(left.name, right.name) ||
        collator.compare(left.slug, right.slug),
    );

  return catalogUpdatedAppsSchema.parse({ apps: apps.map(appSummary) });
}

export async function getRanking(period: RankingPeriod, filter?: CatalogFilter) {
  const counts = downloadCounts(await getDownloadHistory(), rankingDays[period]);

  if (!counts) {
    return catalogRankingSchema.parse({ period, entries: null });
  }

  const apps = await selectedApps(filter);
  const entries: Array<{ app: CatalogAppSummary; downloads: number }> = [];

  for (const app of apps) {
    const downloads = counts[app.id];

    if (downloads !== undefined) {
      entries.push({ app: appSummary(app), downloads });
    }
  }

  entries.sort(
    (left, right) =>
      right.downloads - left.downloads ||
      collator.compare(left.app.name, right.app.name) ||
      collator.compare(left.app.slug, right.app.slug),
  );

  return catalogRankingSchema.parse({ period, entries });
}

export async function getArchitectures(filter?: CatalogFilter) {
  return z
    .array(catalogArchitectureSchema)
    .parse(facetItems(await selectedApps(filter), "architecture"));
}

export async function getArchitecture(id: string, filter?: CatalogFilter) {
  const architecture = (await getArchitectures(filter)).find((item) => item.id === id);

  if (!architecture) {
    return undefined;
  }

  return catalogArchitectureDetailsSchema.parse({
    ...architecture,
    apps: (await selectedApps(filter))
      .filter((app) => matchesFacet(app, "architecture", id))
      .map(appSummary),
  });
}
