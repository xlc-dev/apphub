import type { CatalogApp } from "#lib/catalog/model";
import { catalogPageSize, paginationState } from "#lib/site/pagination";
import { type SandboxSummary, sandboxSummary } from "#pipeline/sandbox";
import type { DescriptionBlock } from "#pipeline/schema";

interface SearchableApp {
  name: string;
  summary: string;
  description: DescriptionBlock[];
  developer: { name: string; url?: string | undefined };
  keywords?: string[] | undefined;
  categories: string[];
  mimeTypes?: string[] | undefined;
  origin: { type: "upstream" | "third-party" };
}

export interface SearchIndexEntry {
  slug: string;
  name: string;
  summary: string;
  origin: "upstream" | "third-party";
  categories: string[];
  architectures: string[];
  compatibility: string[];
  appImage: string[];
  display: DisplayBackend[];
  filesystemLocations: string[];
  hostAccess: Array<HostAccess | "unknown">;
  license: string;
  interface: AppInterface | "unknown";
  network: string;
  filesystem: DirectFilesystemAccess | "unknown";
  audio: string;
  process: string;
  devices: string[];
  capabilities: Record<string, string[]>;
  stars?: number | undefined;
  icon: { url: string };
  value: string;
}

export interface CatalogFilters {
  categories: string[];
  architecture: string[];
  compatibility: string[];
  appimage: string[];
  origin: string[];
  license: string[];
  interface: string[];
  display: string[];
  network: string[];
  filesystem: string[];
  location: string[];
  audio: string[];
  process: string[];
  host: string[];
  device: string[];
  capabilities: Record<string, string[]>;
}

const capabilityFilterPrefix = "capability.";

export function capabilityFilterParameter(field: string) {
  return `${capabilityFilterPrefix}${field}`;
}

export function capabilityFromFilterParameter(parameter: string) {
  return parameter.startsWith(capabilityFilterPrefix)
    ? parameter.slice(capabilityFilterPrefix.length)
    : undefined;
}

export const catalogFilterParameters = [
  "architecture",
  "compatibility",
  "appimage",
  "origin",
  "license",
  "interface",
  "display",
  "network",
  "filesystem",
  "location",
  "audio",
  "process",
  "host",
  "device",
] as const;
export const compatibilityFilterValues = ["anylinux"] as const;
export const appImageFilterValues = ["type-1", "type-2", "fuse", "zsync"] as const;
export const displayFilterValues = ["wayland", "x11"] as const;
export const hostAccessFilterValues = ["none", "ipc", "session-bus", "system-bus"] as const;
export const networkFilterValues = ["none", "full"] as const;
export const filesystemFilterValues = ["none", "read-only", "read-write"] as const;
export const interfaceFilterValues = ["graphical", "terminal"] as const;
export const audioFilterValues = ["none", "full"] as const;
export const processFilterValues = ["isolated", "full"] as const;
type DirectFilesystemAccess = (typeof filesystemFilterValues)[number];
type AppInterface = (typeof interfaceFilterValues)[number];
type DisplayBackend = (typeof displayFilterValues)[number];
type HostAccess = (typeof hostAccessFilterValues)[number];

export const searchCardSelectors = {
  link: "[data-app-card-link]",
  icon: "[data-app-card-icon]",
  name: "[data-app-card-name]",
  summary: "[data-app-card-summary]",
  origin: "[data-origin-badge]",
  originLabel: "[data-origin-label]",
  categories: "[data-app-card-categories]",
  categoryCount: "[data-app-card-category-count]",
  stars: "[data-app-card-stars]",
  starCount: "[data-app-card-star-count]",
} as const;

export function catalogSearchValue(app: SearchableApp) {
  const description = app.description.flatMap((block) =>
    block.type === "paragraph" ? block.content : block.items.flat(),
  );

  return [
    app.name,
    app.summary,
    ...description.map(({ value }) => value),
    app.developer.name,
    app.origin.type,
    ...app.categories,
    ...(app.keywords ?? []),
    ...(app.mimeTypes ?? []),
  ]
    .join(" ")
    .toLowerCase();
}

export function matchesSearch(value: string, query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);

  return terms[0] === "" || terms.every((term) => value.includes(term));
}

export function searchRelevance(app: Pick<SearchIndexEntry, "name" | "summary">, query: string) {
  const normalized = query.trim().toLowerCase();

  if (normalized === "") {
    return 0;
  }

  const name = app.name.toLowerCase();

  if (name === normalized) {
    return 0;
  }
  if (name.startsWith(normalized)) {
    return 1;
  }
  if (normalized.split(/\s+/).every((term) => name.includes(term))) {
    return 2;
  }
  if (app.summary.toLowerCase().includes(normalized)) {
    return 3;
  }

  return 4;
}

export function directFilesystemAccess(
  rules: Array<{ access: "read-only" | "read-write" }>,
): DirectFilesystemAccess {
  if (rules.some(({ access }) => access === "read-write")) {
    return "read-write";
  }

  return rules.length > 0 ? "read-only" : "none";
}

export function appInterface(display: string): AppInterface {
  return display === "none" ? "terminal" : "graphical";
}

export function displayBackends(display: string): DisplayBackend[] {
  if (display === "wayland-or-x11") {
    return ["wayland", "x11"];
  }
  if (display === "wayland" || display === "x11") {
    return [display];
  }

  return [];
}

export function hostAccess(
  sandbox: Pick<Extract<SandboxSummary, { supported: true }>, "ipc" | "sessionBus" | "systemBus">,
): HostAccess[] {
  const access: HostAccess[] = [];

  if (sandbox.ipc) {
    access.push("ipc");
  }
  if (sandbox.sessionBus.access !== "none") {
    access.push("session-bus");
  }
  if (sandbox.systemBus.access !== "none") {
    access.push("system-bus");
  }

  return access.length > 0 ? access : ["none"];
}

export function isAnyLinuxArtifact(name: string) {
  return /(?:^|[^a-z0-9])anylinux(?:[^a-z0-9]|$)/i.test(name);
}

export function hasAnyLinuxBuild(app: Pick<CatalogApp, "releases">) {
  return app.releases[0]?.artifacts.some(({ capabilities }) => capabilities?.anylinux) ?? false;
}

export function appImageCapabilities(app: Pick<CatalogApp, "releases">) {
  const values = new Set<string>();

  for (const { capabilities } of app.releases[0]?.artifacts ?? []) {
    if (capabilities?.runtimeType) {
      values.add(`type-${capabilities.runtimeType}`);
    }
    if (capabilities?.fuse) {
      values.add("fuse");
    }
    if (capabilities?.zsync) {
      values.add("zsync");
    }
  }

  return [...values];
}

function matchesAny(selected: string[], values: string[]) {
  return selected.length === 0 || selected.some((value) => values.includes(value));
}

export function matchesCatalogFilters(app: SearchIndexEntry, filters: CatalogFilters) {
  return (
    matchesAny(filters.categories, app.categories) &&
    matchesAny(filters.architecture, app.architectures) &&
    matchesAny(filters.compatibility, app.compatibility) &&
    matchesAny(filters.appimage, app.appImage) &&
    matchesAny(filters.origin, [app.origin]) &&
    matchesAny(filters.license, [app.license]) &&
    matchesAny(filters.interface, [app.interface]) &&
    matchesAny(filters.display, app.display) &&
    matchesAny(filters.network, [app.network]) &&
    matchesAny(filters.filesystem, [app.filesystem]) &&
    matchesAny(filters.location, app.filesystemLocations) &&
    matchesAny(filters.audio, [app.audio]) &&
    matchesAny(filters.process, [app.process]) &&
    matchesAny(filters.host, app.hostAccess) &&
    matchesAny(filters.device, app.devices) &&
    Object.entries(filters.capabilities).every(([field, values]) =>
      matchesAny(values, app.capabilities[field] ?? []),
    )
  );
}

export function searchPage(
  index: SearchIndexEntry[],
  query: string,
  filters: CatalogFilters,
  requestedPage: number,
  pageSize = catalogPageSize,
) {
  const matches = index
    .map((app, position) => ({ app, position, relevance: searchRelevance(app, query) }))
    .filter(({ app }) => matchesSearch(app.value, query) && matchesCatalogFilters(app, filters))
    .sort((left, right) => left.relevance - right.relevance || left.position - right.position)
    .map(({ app }) => app);
  const state = paginationState(matches.length, requestedPage, pageSize);

  return {
    apps: matches.slice(state.start, state.end),
    page: state.page,
    pages: state.pages,
    total: matches.length,
  };
}

export function searchIndexEntry(app: CatalogApp, stars?: number): SearchIndexEntry {
  const appImage = appImageCapabilities(app);
  const sandbox = sandboxSummary(app.sandbox);
  const capabilities = sandbox.supported
    ? Object.fromEntries(sandbox.capabilities.map(({ field, values }) => [field, values]))
    : {};

  return {
    slug: app.slug,
    name: app.name,
    summary: app.summary,
    origin: app.origin.type,
    categories: app.categories,
    architectures: app.releases[0]?.artifacts.map(({ architecture }) => architecture) ?? [],
    compatibility: hasAnyLinuxBuild(app) ? ["anylinux"] : [],
    appImage,
    display: sandbox.supported ? displayBackends(sandbox.display) : [],
    filesystemLocations: sandbox.supported
      ? sandbox.filesystem.map(({ location }) => location)
      : [],
    hostAccess: sandbox.supported ? hostAccess(sandbox) : ["unknown"],
    license: app.projectLicense,
    interface: sandbox.supported ? appInterface(sandbox.display) : "unknown",
    network: sandbox.supported ? sandbox.network : "unknown",
    filesystem: sandbox.supported ? directFilesystemAccess(sandbox.filesystem) : "unknown",
    audio: sandbox.supported ? sandbox.audio : "unknown",
    process: sandbox.supported ? sandbox.processes : "unknown",
    devices: sandbox.supported
      ? sandbox.devices.length > 0
        ? [...new Set(sandbox.devices.map(({ category }) => category))]
        : ["none"]
      : ["unknown"],
    capabilities,
    stars,
    icon: { url: app.icon.url },
    value: `${catalogSearchValue(app)} ${appImage.join(" ")} ${Object.entries(capabilities)
      .flatMap(([field, values]) => [field, ...values])
      .join(" ")}`,
  };
}
