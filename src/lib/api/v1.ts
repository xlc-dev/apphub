import type { ApiResourcePath, ApiVersion } from "#lib/api/paths";
import {
  apiAppSummary,
  getApiApp,
  getApiArchitecture,
  getApiArchitectures,
  getApiCategories,
  getApiCategory,
  getApiMetadata,
} from "#lib/api/v1-resources";
import {
  type ApiAppSummary,
  type ApiPagination,
  type ApiSnapshot,
  apiAppDetailSchema,
  apiArchitectureListSchema,
  apiCategoryListSchema,
  apiFilteredPageSchema,
  apiMetadataV1Schema,
  apiNewPageSchema,
  apiRankingPageSchema,
  apiSummaryPageSchema,
  apiV1JsonSchema,
} from "#lib/api/v1-schema";
import { type FacetType, facetResourcePath } from "#lib/catalog/facets";
import { getCatalogSnapshot } from "#lib/catalog/loader";
import type { RankingPeriod } from "#lib/catalog/model";
import {
  getAppSummaries,
  getArchitectures,
  getCategories,
  getNewApps,
  getRanking,
  getUpdatedApps,
} from "#lib/catalog/queries";
import { sitePath } from "#lib/site/paths";

const apiBasePath = "/api/v1";
const apiPageSize = 50;
const rankingPeriods: RankingPeriod[] = ["week", "month", "all-time"];

function apiPagePath(basePath: string, page: number) {
  return sitePath(page === 1 ? basePath : `${basePath.replace(/\.json$/, "")}/page/${page}.json`);
}

function pagination(totalItems: number, requestedPage: number, basePath: string): ApiPagination {
  const totalPages = Math.max(1, Math.ceil(totalItems / apiPageSize));
  const page = Math.min(Math.max(requestedPage, 1), totalPages);

  return {
    page,
    pageSize: apiPageSize,
    totalItems,
    totalPages,
    previous: page > 1 ? apiPagePath(basePath, page - 1) : null,
    next: page < totalPages ? apiPagePath(basePath, page + 1) : null,
  };
}

function pageItems<T>(items: T[], requestedPage: number, basePath: string) {
  const state = pagination(items.length, requestedPage, basePath);
  const start = (state.page - 1) * state.pageSize;

  return { pagination: state, items: items.slice(start, start + state.pageSize) };
}

function pagePaths(
  base: string,
  totalItems: number,
  load: (page: number) => Promise<unknown>,
): ApiResourcePath[] {
  const totalPages = Math.max(1, Math.ceil(totalItems / apiPageSize));

  return Array.from({ length: Math.max(0, totalPages - 1) }, (_, index) => {
    const page = index + 2;

    return { path: `${base}/page/${page}`, load: () => load(page) };
  });
}

function getApiSnapshot(): ApiSnapshot {
  return getCatalogSnapshot();
}

export async function getApiAppPage(page = 1) {
  const apps = await getAppSummaries();

  return apiSummaryPageSchema.parse({
    ...getApiSnapshot(),
    ...pageItems(apps.map(apiAppSummary), page, `${apiBasePath}/apps.json`),
  });
}

export async function getApiAppDetail(id: string) {
  const resource = await getApiApp(id);

  if (!resource) {
    return undefined;
  }

  return apiAppDetailSchema.parse({
    ...getApiSnapshot(),
    app: resource,
  });
}

const apiFacetReaders = {
  category: getApiCategory,
  architecture: getApiArchitecture,
} satisfies Record<FacetType, (id: string) => Promise<{ apps: ApiAppSummary[] } | undefined>>;

export async function getApiFacetPage(type: FacetType, id: string, page = 1) {
  const facet = await apiFacetReaders[type](id);

  if (!facet) {
    return undefined;
  }

  return apiFilteredPageSchema.parse({
    ...getApiSnapshot(),
    filter: { type, id },
    ...pageItems(facet.apps, page, facetResourcePath(type, id, apiBasePath)),
  });
}

export async function getApiNewPage(page = 1) {
  const collection = await getNewApps();

  return apiNewPageSchema.parse({
    ...getApiSnapshot(),
    windowDays: collection.windowDays,
    ...pageItems(collection.apps.map(apiAppSummary), page, `${apiBasePath}/new.json`),
  });
}

export async function getApiUpdatedPage(page = 1) {
  const collection = await getUpdatedApps();

  return apiSummaryPageSchema.parse({
    ...getApiSnapshot(),
    ...pageItems(collection.apps.map(apiAppSummary), page, `${apiBasePath}/updated.json`),
  });
}

export async function getApiRankingPage(period: RankingPeriod, page = 1) {
  const collection = await getRanking(period);

  return apiRankingPageSchema.parse({
    ...getApiSnapshot(),
    period,
    ...(collection.entries === null
      ? { pagination: null, items: null }
      : pageItems(
          collection.entries.map(({ app, downloads }) => ({
            app: apiAppSummary(app),
            downloads,
          })),
          page,
          `${apiBasePath}/trending/${period}.json`,
        )),
  });
}

export async function getApiCategoryList() {
  return apiCategoryListSchema.parse({
    ...getApiSnapshot(),
    items: await getApiCategories(),
  });
}

export async function getApiArchitectureList() {
  return apiArchitectureListSchema.parse({
    ...getApiSnapshot(),
    items: await getApiArchitectures(),
  });
}

export async function getApiV1Metadata() {
  const metadata = await getApiMetadata();

  return apiMetadataV1Schema.parse({
    ...getApiSnapshot(),
    version: "v1",
    ...metadata,
  });
}

function requireFacetPage(type: FacetType, id: string) {
  return async (page: number) => {
    const body = await getApiFacetPage(type, id, page);

    if (!body) {
      throw new Error(`Missing ${type}: ${id}`);
    }

    return body;
  };
}

async function appResourcePaths(): Promise<ApiResourcePath[]> {
  const apps = await getAppSummaries();

  return [
    { path: "apps", load: () => getApiAppPage(1) },
    ...pagePaths("apps", apps.length, getApiAppPage),
    ...apps.map(({ id }) => ({
      path: `apps/${id}`,
      load: async () => {
        const body = await getApiAppDetail(id);

        if (!body) {
          throw new Error(`Missing app resource: ${id}`);
        }

        return body;
      },
    })),
  ];
}

function facetResourcePaths(
  type: FacetType,
  collection: string,
  items: Array<{ id: string; count: number }>,
): ApiResourcePath[] {
  return items.flatMap(({ id, count }) => {
    const load = requireFacetPage(type, id);

    return [
      { path: `${collection}/${id}`, load: () => load(1) },
      ...pagePaths(`${collection}/${id}`, count, load),
    ];
  });
}

async function rankingResourcePaths(): Promise<ApiResourcePath[]> {
  const groups = await Promise.all(
    rankingPeriods.map(async (period) => {
      const entries = (await getRanking(period)).entries;

      if (!entries) {
        return [{ path: `trending/${period}`, load: () => getApiRankingPage(period, 1) }];
      }

      return [
        { path: `trending/${period}`, load: () => getApiRankingPage(period, 1) },
        ...pagePaths(`trending/${period}`, entries.length, (page) =>
          getApiRankingPage(period, page),
        ),
      ];
    }),
  );

  return groups.flat();
}

async function buildApiV1Resources(): Promise<ApiResourcePath[]> {
  const [apps, categories, architectures, newApps, updatedApps, rankings] = await Promise.all([
    appResourcePaths(),
    getCategories(),
    getArchitectures(),
    getNewApps(),
    getUpdatedApps(),
    rankingResourcePaths(),
  ]);

  return [
    ...apps,
    { path: "categories", load: () => getApiCategoryList() },
    ...facetResourcePaths("category", "categories", categories),
    { path: "architectures", load: () => getApiArchitectureList() },
    ...facetResourcePaths("architecture", "architectures", architectures),
    { path: "new", load: () => getApiNewPage(1) },
    ...pagePaths("new", newApps.apps.length, getApiNewPage),
    { path: "updated", load: () => getApiUpdatedPage(1) },
    ...pagePaths("updated", updatedApps.apps.length, getApiUpdatedPage),
    ...rankings,
    { path: "meta", load: () => getApiV1Metadata() },
    { path: "schema", load: () => Promise.resolve(apiV1JsonSchema) },
  ];
}

let resourcesPromise: Promise<Map<string, ApiResourcePath>> | undefined;

function apiV1Resources() {
  resourcesPromise ??= buildApiV1Resources().then(
    (resources) => new Map(resources.map((resource) => [resource.path, resource])),
  );

  return resourcesPromise;
}

export const apiV1: ApiVersion = {
  version: "v1",
  async paths() {
    return [...(await apiV1Resources()).keys()];
  },
  async resolve(path) {
    const resource = (await apiV1Resources()).get(path);

    if (!resource) {
      throw new Error(`Unknown API resource: ${path}`);
    }

    return resource.load();
  },
};
