import type { RankingPeriod } from "#lib/catalog-model";
import {
  getAppSummaries,
  getCategories,
  getNewApps,
  getRanking,
  getUpdatedApps,
} from "#lib/catalog-queries";
import { defaultLocale, locales } from "#lib/locales";
import { catalogPageSize } from "#lib/pagination";

interface StaticPath {
  params: Record<string, string>;
  props?: Record<string, unknown>;
}

export function localePaths<T extends StaticPath = { params: Record<string, string> }>(
  paths: T[] = [{ params: {} }] as T[],
) {
  return locales.flatMap((locale) =>
    paths.map((path) => ({
      ...path,
      params: { locale: locale === defaultLocale ? undefined : locale, ...path.params },
    })),
  );
}

function paginationPaths(total: number) {
  const pages = Math.ceil(total / catalogPageSize);

  return Array.from({ length: Math.max(0, pages - 1) }, (_, index) => ({
    params: { page: String(index + 2) },
    props: { page: index + 2 },
  }));
}

export async function newAppPagePaths() {
  return paginationPaths((await getNewApps()).apps.length);
}

export async function updatedAppPagePaths() {
  return paginationPaths((await getUpdatedApps()).apps.length);
}

export async function rankingPagePaths(period: RankingPeriod) {
  return paginationPaths((await getRanking(period)).entries?.length ?? 0);
}

export async function categoryPagePaths() {
  const apps = await getAppSummaries();
  const categories = await getCategories();

  return categories.flatMap(({ id, name, slug }) =>
    paginationPaths(apps.filter((app) => app.categories.includes(id)).length).map(
      ({ params, props }) => ({
        params: { category: slug, ...params },
        props: { category: id, categoryName: name, ...props },
      }),
    ),
  );
}
