import { categoryName } from "#lib/catalog/categories";
import { isSearchIndexManifest } from "#lib/search/format";
import {
  type CatalogFilters,
  type SearchIndexEntry,
  capabilityFromFilterParameter,
  catalogFilterParameters,
  searchCardSelectors,
  searchPage,
} from "#lib/search/query";
import { sitePath } from "#lib/site/paths";

import { buttonClasses } from "../components/ui/buttonStyles.ts";
import { optimizeImageLoading } from "./image-loading.ts";

const paginationControlClass = buttonClasses("outline", "default");

async function fetchSearchJson(url: string, failed: (status: number) => string) {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(failed(response.status));
  }

  return response.json() as Promise<unknown>;
}

function isCatalogHistoryState(value: unknown): value is { apphubCatalog: true } {
  return (
    typeof value === "object" &&
    value !== null &&
    "apphubCatalog" in value &&
    value.apphubCatalog === true
  );
}

function appCard(app: SearchIndexEntry, template: HTMLTemplateElement) {
  const article = template.content.firstElementChild?.cloneNode(true);

  if (!(article instanceof HTMLElement)) {
    throw new Error("Search card template is empty");
  }

  const link = article.querySelector<HTMLAnchorElement>(searchCardSelectors.link);
  const icon = article.querySelector<HTMLImageElement>(searchCardSelectors.icon);
  const name = article.querySelector<HTMLElement>(searchCardSelectors.name);
  const summary = article.querySelector<HTMLElement>(searchCardSelectors.summary);
  const origin = article.querySelector<HTMLElement>(searchCardSelectors.origin);
  const originLabel = article.querySelector<HTMLElement>(searchCardSelectors.originLabel);
  const categories = article.querySelector<HTMLElement>(searchCardSelectors.categories);
  const categoryCount = article.querySelector<HTMLElement>(searchCardSelectors.categoryCount);
  const stars = article.querySelector<HTMLElement>(searchCardSelectors.stars);
  const starCount = article.querySelector<HTMLElement>(searchCardSelectors.starCount);

  if (
    !link ||
    !icon ||
    !name ||
    !summary ||
    !origin ||
    !originLabel ||
    !categories ||
    !categoryCount ||
    !stars ||
    !starCount
  ) {
    throw new Error("Search card template is incomplete");
  }

  const hiddenCategories = Math.max(0, app.categories.length - 2);

  link.href = sitePath(`/apps/${app.slug}/`);
  icon.src = app.icon.url;
  name.textContent = app.name;
  summary.textContent = app.summary;
  origin.dataset.originBadge = app.origin;
  if (app.origin === "upstream") {
    origin.title =
      "Official means published by the upstream developer. It does not mean audited or safe.";
  } else {
    origin.removeAttribute("title");
  }
  originLabel.textContent = app.origin === "upstream" ? "Official" : "Unofficial";
  categories.textContent = app.categories
    .slice(0, 2)
    .map((category) => categoryName(category))
    .join(", ");
  categoryCount.textContent = `, +${hiddenCategories}`;
  categoryCount.hidden = hiddenCategories === 0;
  stars.hidden = app.stars === undefined;
  if (app.stars !== undefined) {
    stars.setAttribute("aria-label", `${app.stars.toLocaleString("en")} repository stars`);
    starCount.textContent = app.stars.toLocaleString("en");
  }

  return article;
}

function pageLink(page: number, label: string) {
  const link = document.createElement("a");
  const url = new URL(location.href);

  url.searchParams.set("page", String(page));

  link.href = url.toString();
  link.className = paginationControlClass;
  link.dataset.searchPage = "";
  link.textContent = label;

  return link;
}

function disabledPageControl(label: string) {
  const control = document.createElement("span");

  control.className = `${paginationControlClass} opacity-50`;
  control.setAttribute("aria-disabled", "true");
  control.textContent = label;

  return control;
}

export function initializeCatalogSearch() {
  const form = document.querySelector<HTMLFormElement>("[data-catalog-search]");

  if (!form || form.dataset.initialized) {
    return;
  }

  const input = form.querySelector<HTMLInputElement>("[data-catalog-search-input]");
  const status = form.querySelector<HTMLElement>("[data-search-status]");
  const results = document.querySelector<HTMLElement>("[data-catalog-results]");
  const empty = document.querySelector<HTMLElement>("[data-search-empty]");
  const pagination = document.querySelector<HTMLElement>("[data-search-pagination]");
  const cardTemplate = document.querySelector<HTMLTemplateElement>("[data-search-card-template]");
  const filterInputs = Array.from(
    document.querySelectorAll<HTMLInputElement>("[data-catalog-filter]"),
  );
  const clearButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-clear-filters]"),
  );
  const filterControls = Array.from(
    document.querySelectorAll<HTMLElement>("[data-catalog-filter-controls]"),
  );
  const filterMenus = Array.from(
    document.querySelectorAll<HTMLDetailsElement>("[data-filter-menu]"),
  );
  const visibleStatus = document.querySelector<HTMLElement>("[data-visible-filter-status]");

  if (!input || !status || !results || !empty || !pagination || !cardTemplate) {
    return;
  }

  let index: SearchIndexEntry[] | undefined;
  const currentCategory = results.dataset.currentCategory;
  const catalogPath = results.dataset.catalogPath ?? location.pathname;
  history.replaceState({ ...history.state, apphubCatalog: true }, "");
  const allowedFilters = new Set(filterInputs.map(({ name, value }) => `${name}\0${value}`));
  const filterParameters = [
    ...new Set([...catalogFilterParameters, ...filterInputs.map(({ name }) => name)]),
  ];

  const filterValues = (url: URL, parameter: string) => [
    ...new Set(
      url.searchParams
        .getAll(parameter)
        .filter((value) => allowedFilters.has(`${parameter}\0${value}`)),
    ),
  ];

  const filtersFromUrl = (url: URL): CatalogFilters => {
    const capabilities: Record<string, string[]> = {};

    for (const parameter of filterParameters) {
      const field = capabilityFromFilterParameter(parameter);

      if (field !== undefined) {
        capabilities[field] = filterValues(url, parameter);
      }
    }

    return {
      categories: currentCategory ? [currentCategory] : [],
      architecture: filterValues(url, "architecture"),
      compatibility: filterValues(url, "compatibility"),
      appimage: filterValues(url, "appimage"),
      origin: filterValues(url, "origin"),
      license: filterValues(url, "license"),
      interface: filterValues(url, "interface"),
      display: filterValues(url, "display"),
      network: filterValues(url, "network"),
      filesystem: filterValues(url, "filesystem"),
      location: filterValues(url, "location"),
      audio: filterValues(url, "audio"),
      process: filterValues(url, "process"),
      host: filterValues(url, "host"),
      device: filterValues(url, "device"),
      capabilities,
    };
  };

  const syncControls = (url: URL) => {
    for (const input of filterInputs) {
      input.checked = url.searchParams.getAll(input.name).includes(input.value);
    }

    const hasFilters = filterParameters.some(
      (parameter) => filterValues(url, parameter).length > 0,
    );

    for (const button of clearButtons) {
      button.disabled = !hasFilters;
    }

    for (const menu of filterMenus) {
      const count = menu.querySelector<HTMLElement>("[data-filter-count]");
      const selected = new Set(
        Array.from(menu.querySelectorAll<HTMLInputElement>("[data-catalog-filter]:checked")).map(
          ({ name, value }) => `${name}\0${value}`,
        ),
      ).size;

      if (count) {
        count.textContent = String(selected);
        count.classList.toggle("invisible", selected === 0);
      }
    }

    for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-category-link]")) {
      const destination = new URL(link.href);

      for (const parameter of ["q", ...filterParameters]) {
        destination.searchParams.delete(parameter);
        for (const value of url.searchParams.getAll(parameter)) {
          destination.searchParams.append(parameter, value);
        }
      }

      destination.searchParams.delete("page");
      link.href = destination.toString();
    }
  };

  form.dataset.initialized = "true";
  for (const controls of filterControls) {
    controls.classList.remove("invisible");
    controls.inert = false;
    controls.removeAttribute("aria-hidden");
  }

  const filter = async () => {
    const query = input.value.trim();
    const url = new URL(location.href);

    if (url.pathname !== catalogPath) {
      url.pathname = catalogPath;
      history.replaceState(null, "", url);
    }

    const filters = filtersFromUrl(url);
    const indexPath = currentCategory
      ? `/search-index/${encodeURIComponent(currentCategory)}.json`
      : "/search-index.json";

    if (!index) {
      const failed = (status: number) => `Search index request failed with HTTP ${status}`;
      const manifest = await fetchSearchJson(sitePath(indexPath), failed);

      if (!isSearchIndexManifest(manifest)) {
        throw new Error("Search index response is invalid");
      }

      const siteRoot = new URL(sitePath("/"), location.origin);
      const shards = await Promise.all(
        manifest.shards.map(async (shard) => {
          const entries = await fetchSearchJson(new URL(shard, siteRoot).toString(), failed);

          if (!Array.isArray(entries)) {
            throw new Error("Search index response is invalid");
          }

          return entries as SearchIndexEntry[];
        }),
      );

      index = shards.flat();
    }

    const requestedPage = Number(url.searchParams.get("page") ?? "1");
    const page = searchPage(index, query, filters, requestedPage);
    const grid = document.createElement("div");

    grid.className = "grid gap-4 md:grid-cols-2 xl:grid-cols-3";
    grid.append(...page.apps.map((app) => appCard(app, cardTemplate)));
    results.replaceChildren(grid);
    requestAnimationFrame(() => optimizeImageLoading(grid));

    const pageStatus = document.createElement("span");

    pageStatus.className = "min-w-24 text-center text-sm text-[var(--muted)]";
    pageStatus.textContent = `Page ${page.page} of ${page.pages}`;
    pagination.replaceChildren(
      page.page > 1 ? pageLink(page.page - 1, "Previous") : disabledPageControl("Previous"),
      pageStatus,
      page.page < page.pages ? pageLink(page.page + 1, "Next") : disabledPageControl("Next"),
    );
    pagination.hidden = page.pages <= 1;

    empty.hidden = page.total !== 0;
    status.textContent = page.total === 1 ? "1 app found" : `${page.total} apps found`;
    if (visibleStatus) {
      visibleStatus.textContent = status.textContent;
    }
  };

  const runFilter = () => {
    void filter().catch((error: unknown) => {
      status.textContent = error instanceof Error ? error.message : String(error);
    });
  };

  pagination.addEventListener("click", (event) => {
    const target = event.target;

    if (
      !(target instanceof Element) ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }

    const link = target.closest<HTMLAnchorElement>("a[data-search-page]");
    if (!link) {
      return;
    }

    event.preventDefault();
    history.pushState({ ...history.state, apphubCatalog: true }, "", link.href);
    runFilter();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();

    const url = new URL(location.href);

    url.pathname = catalogPath;
    if (input.value.trim()) {
      url.searchParams.set("q", input.value.trim());
    } else {
      url.searchParams.delete("q");
    }
    url.searchParams.delete("page");
    history.pushState({ ...history.state, apphubCatalog: true }, "", url);
    syncControls(url);
    runFilter();
  });

  for (const filterInput of filterInputs) {
    filterInput.addEventListener("change", () => {
      const url = new URL(location.href);
      const selected = new Set(filterValues(url, filterInput.name));

      url.pathname = catalogPath;
      if (filterInput.checked) {
        selected.add(filterInput.value);
      } else {
        selected.delete(filterInput.value);
      }

      url.searchParams.delete(filterInput.name);
      for (const input of filterInputs) {
        if (input.name === filterInput.name && selected.delete(input.value)) {
          url.searchParams.append(input.name, input.value);
        }
      }

      url.searchParams.delete("page");
      history.pushState({ ...history.state, apphubCatalog: true }, "", url);
      syncControls(url);
      runFilter();
    });
  }

  for (const button of clearButtons) {
    button.addEventListener("click", () => {
      const url = new URL(location.href);

      url.pathname = catalogPath;
      for (const parameter of filterParameters) {
        url.searchParams.delete(parameter);
      }
      url.searchParams.delete("page");
      history.pushState({ ...history.state, apphubCatalog: true }, "", url);
      syncControls(url);
      runFilter();
    });
  }

  for (const menu of filterMenus) {
    menu.addEventListener("toggle", () => {
      if (!menu.open) {
        return;
      }

      for (const other of filterMenus) {
        if (other !== menu) {
          other.open = false;
        }
      }
    });
  }

  document.addEventListener("click", (event) => {
    const target = event.target;

    if (target instanceof Node && !filterMenus.some((menu) => menu.contains(target))) {
      for (const menu of filterMenus) {
        menu.open = false;
      }
    }
  });

  window.addEventListener(
    "popstate",
    (event) => {
      if (!isCatalogHistoryState(event.state) || location.pathname !== catalogPath) {
        return;
      }

      event.stopImmediatePropagation();
      const url = new URL(location.href);

      input.value = url.searchParams.get("q") ?? "";
      syncControls(url);
      runFilter();
    },
    { capture: true },
  );

  const url = new URL(location.href);

  input.value = url.searchParams.get("q") ?? "";
  syncControls(url);
  if (
    input.value ||
    filterParameters.some((parameter) => filterValues(url, parameter).length > 0)
  ) {
    runFilter();
  }
}
