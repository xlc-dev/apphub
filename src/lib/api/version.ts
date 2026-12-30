import type { ZodType } from "zod";

import type { ApiResourcePath } from "#lib/api/paths";
import { createApiSchemas } from "#lib/api/schema";
import { type FacetType, facetResourcePath } from "#lib/catalog/facets";
import { getCatalogSnapshot } from "#lib/catalog/loader";
import type { CatalogAppSummary, RankingPeriod } from "#lib/catalog/model";
import {
  type CatalogFilter,
  getAppSummaries,
  getArchitectures,
  getCategories,
  getNewApps,
  getRanking,
  getUpdatedApps,
} from "#lib/catalog/queries";
import { sitePath } from "#lib/site/paths";

const apiPageSize = 50;
const rankingPeriods: RankingPeriod[] = ["week", "month", "all-time"];

interface ApiVersionResources<TSummary, TMetadata extends object> {
  filter: CatalogFilter;
  apiAppSummary: (app: CatalogAppSummary) => TSummary;
  getApiApp: (id: string) => Promise<unknown>;
  getApiCategories: () => Promise<unknown[]>;
  getApiCategory: (id: string) => Promise<{ apps: TSummary[] } | undefined>;
  getApiArchitectures: () => Promise<unknown[]>;
  getApiArchitecture: (id: string) => Promise<{ apps: TSummary[] } | undefined>;
  getApiMetadata: () => Promise<TMetadata>;
}

interface ApiVersionConfig<TSummary, TMetadata extends object, TSandbox extends ZodType> {
  version: string;
  sandbox: TSandbox;
  resources: ApiVersionResources<TSummary, TMetadata>;
}

function apiPagePath(basePath: string, page: number) {
  return sitePath(page === 1 ? basePath : `${basePath.replace(/\.json$/, "")}/page/${page}.json`);
}

function pagination(totalItems: number, requestedPage: number, basePath: string) {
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

function getApiSnapshot() {
  return getCatalogSnapshot();
}

export function createApiVersion<
  const TVersion extends string,
  TSandbox extends ZodType,
  TSummary,
  TMetadata extends object,
>({
  version,
  sandbox,
  resources,
}: ApiVersionConfig<TSummary, TMetadata, TSandbox> & { version: TVersion }) {
  const schemas = createApiSchemas({ version, sandbox });
  const apiBasePath = `/api/${version}`;
  const { apiAppSummary, filter } = resources;

  async function getApiAppPage(page = 1) {
    const apps = await getAppSummaries(filter);

    return schemas.summaryPage.parse({
      ...getApiSnapshot(),
      ...pageItems(apps.map(apiAppSummary), page, `${apiBasePath}/apps.json`),
    });
  }

  async function getApiAppDetail(id: string) {
    const resource = await resources.getApiApp(id);

    if (!resource) {
      return undefined;
    }

    return schemas.appDetail.parse({
      ...getApiSnapshot(),
      app: resource,
    });
  }

  const apiFacetReaders = {
    category: resources.getApiCategory,
    architecture: resources.getApiArchitecture,
  } satisfies Record<FacetType, (id: string) => Promise<{ apps: TSummary[] } | undefined>>;

  async function getApiFacetPage(type: FacetType, id: string, page = 1) {
    const facet = await apiFacetReaders[type](id);

    if (!facet) {
      return undefined;
    }

    return schemas.filteredPage.parse({
      ...getApiSnapshot(),
      filter: { type, id },
      ...pageItems(facet.apps, page, facetResourcePath(type, id, apiBasePath)),
    });
  }

  async function getApiNewPage(page = 1) {
    const collection = await getNewApps(undefined, filter);

    return schemas.newPage.parse({
      ...getApiSnapshot(),
      windowDays: collection.windowDays,
      ...pageItems(collection.apps.map(apiAppSummary), page, `${apiBasePath}/new.json`),
    });
  }

  async function getApiUpdatedPage(page = 1) {
    const collection = await getUpdatedApps(filter);

    return schemas.summaryPage.parse({
      ...getApiSnapshot(),
      ...pageItems(collection.apps.map(apiAppSummary), page, `${apiBasePath}/updated.json`),
    });
  }

  async function getApiRankingPage(period: RankingPeriod, page = 1) {
    const collection = await getRanking(period, filter);

    return schemas.rankingPage.parse({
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

  async function getApiCategoryList() {
    return schemas.categoryList.parse({
      ...getApiSnapshot(),
      items: await resources.getApiCategories(),
    });
  }

  async function getApiArchitectureList() {
    return schemas.architectureList.parse({
      ...getApiSnapshot(),
      items: await resources.getApiArchitectures(),
    });
  }

  async function getApiMetadata() {
    const metadata = await resources.getApiMetadata();

    return schemas.metadata.parse({
      ...getApiSnapshot(),
      version,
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
    const apps = await getAppSummaries(filter);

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
        const entries = (await getRanking(period, filter)).entries;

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

  async function buildApiVersionResources(): Promise<ApiResourcePath[]> {
    const [apps, categories, architectures, newApps, updatedApps, rankings] = await Promise.all([
      appResourcePaths(),
      getCategories(filter),
      getArchitectures(filter),
      getNewApps(undefined, filter),
      getUpdatedApps(filter),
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
      { path: "meta", load: () => getApiMetadata() },
      { path: "schema", load: () => Promise.resolve(schemas.jsonSchema) },
    ];
  }

  let resourcesPromise: Promise<Map<string, ApiResourcePath>> | undefined;

  function apiResources() {
    resourcesPromise ??= buildApiVersionResources().then(
      (entries) => new Map(entries.map((resource) => [resource.path, resource])),
    );

    return resourcesPromise;
  }

  return {
    version,
    async paths() {
      return [...(await apiResources()).keys()];
    },
    async resolve(path: string) {
      const resource = (await apiResources()).get(path);

      if (!resource) {
        throw new Error(`Unknown API resource: ${path}`);
      }

      return resource.load();
    },
    contract: {
      version,
      jsonSchema: schemas.jsonSchema,
      resource: schemas.resource,
      appDetail: schemas.appDetail,
      metadata: schemas.metadata,
      summaryPage: schemas.summaryPage,
    },
  };
}
