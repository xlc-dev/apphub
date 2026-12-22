import { readFile, readdir, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { z } from "zod";

import { readResponse, safeFetch } from "#catalog/http";
import { type AppManifest, appManifestSchema } from "#catalog/schema";
import { forEachConcurrent } from "#scripts/concurrency";
import { writeJsonAtomic } from "#scripts/files";

const readmeUrl =
  "https://raw.githubusercontent.com/pkgforge-dev/Anylinux-AppImages/main/README.md";
const reviewedTreeUrl =
  "https://api.github.com/repos/pkgforge-dev/Anylinux-Metadata/git/trees/main?recursive=1";
const reviewedRawBase = "https://raw.githubusercontent.com/pkgforge-dev/Anylinux-Metadata/main/";
const placeholderScreenshotPrefix =
  "https://raw.githubusercontent.com/pkgforge-dev/Anylinux-AppImages/";
const textSizeLimit = 8 * 1024 * 1024;
const jsonSizeLimit = 4 * 1024 * 1024;
const requestTimeout = 30_000;
const requestHeaders = { "User-Agent": "AppHub AnyLinux importer" };

interface Options {
  write: boolean;
  limit: number;
  slugs: string[];
  report: string | undefined;
}

interface AnyLinuxApp {
  name: string;
  repository: string;
}

interface ReviewedManifests {
  manifests: Map<string, AppManifest>;
  errors: Map<string, string>;
}

interface ImportResult {
  slug: string;
  name: string;
  repository: string;
  status: "ready" | "written" | "skipped" | "removed";
  action?: "add" | "update" | "remove";
  reason?: string;
  detail?: string;
}

interface MediaProblem {
  reason: string;
  detail: string;
}

const rowPattern = /^\|\s*\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)\s*\|/;

const treeSchema = z.object({
  tree: z.array(z.object({ path: z.string(), type: z.string() })),
});

const githubRepositorySchema = z.object({
  archived: z.boolean(),
  disabled: z.boolean().optional(),
  pushed_at: z.iso.datetime({ offset: true }).nullable().optional(),
});

const githubReleaseSchema = z.object({
  published_at: z.iso.datetime({ offset: true }).nullable(),
  draft: z.boolean(),
  prerelease: z.boolean(),
});

type GithubRepository = z.infer<typeof githubRepositorySchema>;
type GithubRelease = z.infer<typeof githubReleaseSchema>;

function apiHeaders() {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    ...requestHeaders,
  };

  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  return headers;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function formatIssues(error: z.ZodError) {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join(" | ");
}

function reportOption(arguments_: string[]): string | undefined {
  const index = arguments_.indexOf("--report");

  return index >= 0 ? arguments_[index + 1] : undefined;
}

function readOptions(arguments_: string[]): Options {
  const options: Options = { write: false, limit: 25, slugs: [], report: undefined };

  for (let index = 0; index < arguments_.length; index++) {
    const argument = arguments_[index]!;

    if (argument === "--write") {
      options.write = true;
    } else if (argument === "--limit") {
      const value = arguments_[++index];

      if (value === undefined) {
        throw new Error("--limit requires a non-negative integer");
      }

      options.limit = Number(value);

      if (!Number.isInteger(options.limit) || options.limit < 0) {
        throw new Error("--limit requires a non-negative integer");
      }
    } else if (argument === "--slug") {
      const value = arguments_[++index];

      if (value === undefined) {
        throw new Error("--slug requires a comma-separated slug list");
      }

      options.slugs.push(
        ...value
          .split(",")
          .map((slug) => slug.trim())
          .filter(Boolean),
      );
    } else if (argument === "--report") {
      const value = arguments_[++index];

      if (value === undefined) {
        throw new Error("--report requires a path");
      }

      options.report = value;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  return options;
}

async function fetchJson<T>(
  url: string,
  schema: z.ZodType<T>,
  headers: Record<string, string> = requestHeaders,
) {
  const response = await safeFetch(url, {
    headers,
    signal: AbortSignal.timeout(requestTimeout),
  });

  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }

  const bytes = await readResponse(response, jsonSizeLimit, url);

  return schema.parse(JSON.parse(bytes.toString("utf8")));
}

async function fetchGithubJson<T>(url: string, schema: z.ZodType<T>): Promise<T | undefined> {
  const response = await safeFetch(url, {
    headers: apiHeaders(),
    signal: AbortSignal.timeout(requestTimeout),
  });

  if (response.status === 404) {
    await response.body?.cancel();

    return undefined;
  }

  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }

  const bytes = await readResponse(response, jsonSizeLimit, url);

  return schema.parse(JSON.parse(bytes.toString("utf8")));
}

const repositoryCache = new Map<string, Promise<GithubRepository | undefined>>();
const releaseCache = new Map<string, Promise<GithubRelease | undefined>>();

function fetchGithubRepository(repository: string) {
  let check = repositoryCache.get(repository);

  if (!check) {
    check = fetchGithubJson(`https://api.github.com/repos/${repository}`, githubRepositorySchema);
    repositoryCache.set(repository, check);
  }

  return check;
}

function fetchLatestGithubRelease(repository: string) {
  let check = releaseCache.get(repository);

  if (!check) {
    check = fetchGithubJson(
      `https://api.github.com/repos/${repository}/releases/latest`,
      githubReleaseSchema,
    );
    releaseCache.set(repository, check);
  }

  return check;
}

async function fetchText(url: string) {
  const response = await safeFetch(url, {
    headers: requestHeaders,
    signal: AbortSignal.timeout(requestTimeout),
  });

  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }

  const bytes = await readResponse(response, textSizeLimit, url);

  return bytes.toString("utf8");
}

function slugify(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function readAnyLinuxApps() {
  const text = await fetchText(readmeUrl);
  const apps = new Map<string, AnyLinuxApp>();

  for (const line of text.split("\n")) {
    const match = rowPattern.exec(line);

    if (!match) {
      continue;
    }

    const name = match[1]!.trim();
    const url = new URL(match[2]!);

    if (name === "..." || /projects with/i.test(name) || url.hostname !== "github.com") {
      continue;
    }

    const repository = url.pathname.replace(/^\/+|\/+$/g, "");

    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
      continue;
    }

    const slug = slugify(name);

    if (slug && !apps.has(slug)) {
      apps.set(slug, { name, repository });
    }
  }

  return apps;
}

async function readReviewedManifests(selectedSlugs: string[] = []): Promise<ReviewedManifests> {
  const { tree } = await fetchJson(reviewedTreeUrl, treeSchema, apiHeaders());
  const paths = tree
    .filter(
      (entry) =>
        entry.type === "blob" && entry.path.startsWith("apps/") && entry.path.endsWith(".json"),
    )
    .map((entry) => entry.path)
    .filter(
      (path) =>
        !selectedSlugs.length ||
        selectedSlugs.includes(path.slice("apps/".length, -".json".length)),
    );
  const manifests = new Map<string, AppManifest>();
  const errors = new Map<string, string>();

  await forEachConcurrent(paths, 4, async (path) => {
    const slug = path.slice("apps/".length, -".json".length);
    const result = await readReviewedManifest(path);

    if (result.manifest) {
      manifests.set(slug, result.manifest);
    }
    if (result.error) {
      errors.set(slug, result.error);
    }
  });

  return { manifests, errors };
}

async function readReviewedManifest(path: string) {
  const url = `${reviewedRawBase}${path}`;

  try {
    const value = await fetchJson(url, z.unknown());
    const parsed = appManifestSchema.safeParse(value);

    if (!parsed.success) {
      return { error: formatIssues(parsed.error) };
    }

    return { manifest: parsed.data };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

async function readExistingCatalog() {
  const files = (await readdir("apps")).filter((file) => file.endsWith(".json"));
  const appstreamIds = new Map<string, string>();
  const releaseRepositories = new Map<string, string>();
  const manifests = new Map<string, AppManifest>();

  for (const file of files) {
    const value = JSON.parse(await readFile(`apps/${file}`, "utf8")) as unknown;
    const parsed = appManifestSchema.safeParse(value);

    if (!parsed.success) {
      throw new Error(`apps/${file}: ${formatIssues(parsed.error)}`);
    }

    const slug = file.slice(0, -".json".length);

    appstreamIds.set(manifestAppstreamId(parsed.data).toLowerCase(), file);
    releaseRepositories.set(releaseRepositoryKey(parsed.data.releaseSource), file);
    manifests.set(slug, parsed.data);
  }

  return { appstreamIds, releaseRepositories, manifests };
}

const availability = new Map<string, Promise<boolean>>();

function respondOk(url: string) {
  let check = availability.get(url);

  if (check) {
    return check;
  }

  check = (async () => {
    for (const method of ["HEAD", "GET"]) {
      try {
        const response = await safeFetch(url, {
          method,
          headers: requestHeaders,
          signal: AbortSignal.timeout(requestTimeout),
        });

        await response.body?.cancel();

        if (response.ok) {
          return true;
        }
        if (response.status !== 403 && response.status !== 405) {
          return false;
        }
      } catch {
        return false;
      }
    }

    return false;
  })();
  availability.set(url, check);

  return check;
}

function isPlaceholderScreenshot(source: string) {
  return source.startsWith(placeholderScreenshotPrefix);
}

async function mediaProblem(manifest: AppManifest): Promise<MediaProblem | undefined> {
  if (manifest.appstream.type !== "manual") {
    return undefined;
  }

  const media = manifest.appstream.media;

  if (!(await respondOk(media.icon))) {
    return { reason: "no-live-icon", detail: media.icon };
  }

  for (const screenshot of media.screenshots) {
    if (isPlaceholderScreenshot(screenshot.source)) {
      return { reason: "placeholder-screenshot", detail: screenshot.source };
    }

    if (!(await respondOk(screenshot.source))) {
      return { reason: "no-live-screenshot", detail: screenshot.source };
    }
  }

  return undefined;
}

async function githubProblem(manifest: AppManifest, now: Date) {
  const source = manifest.releaseSource;

  if (source.type !== "github") {
    return undefined;
  }

  const repository = source.repository;
  const [repositoryResult, releaseResult] = await Promise.allSettled([
    fetchGithubRepository(repository),
    fetchLatestGithubRelease(repository),
  ]);

  if (repositoryResult.status === "rejected") {
    return {
      reason: "repository-check-failed",
      detail: errorMessage(repositoryResult.reason).slice(0, 500),
    };
  }

  if (releaseResult.status === "rejected") {
    return {
      reason: "release-check-failed",
      detail: errorMessage(releaseResult.reason).slice(0, 500),
    };
  }

  const repositoryInfo = repositoryResult.value;

  if (!repositoryInfo) {
    return { reason: "missing-release-repository", detail: repository };
  }

  if (repositoryInfo.archived) {
    return { reason: "archived-repository", detail: repository };
  }

  if (repositoryInfo.disabled) {
    return { reason: "disabled-repository", detail: repository };
  }

  const pushedAt = repositoryInfo.pushed_at;

  if (!pushedAt || !Number.isFinite(Date.parse(pushedAt)) || isStaleRelease(pushedAt, now)) {
    return {
      reason: "stale-repository",
      detail: `latest push ${pushedAt ?? "unknown"} is older than 12 months`,
    };
  }

  const release = releaseResult.value;

  if (!release || release.draft || release.prerelease) {
    return { reason: "no-stable-release", detail: repository };
  }

  const publishedAt = release.published_at ?? "";

  if (!Number.isFinite(Date.parse(publishedAt))) {
    return { reason: "invalid-release", detail: publishedAt };
  }

  if (isStaleRelease(publishedAt, now)) {
    return {
      reason: "stale-release",
      detail: `latest release ${publishedAt} is older than 12 months`,
    };
  }

  return undefined;
}

const deadAppReasons = new Set([
  "missing-release-repository",
  "archived-repository",
  "disabled-repository",
  "stale-repository",
  "no-stable-release",
  "stale-release",
]);

export function isDeadAppReason(reason: string) {
  return deadAppReasons.has(reason);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }

  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).sort(([left], [right]) => left.localeCompare(right));

    return `{${entries
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

function sameManifest(left: AppManifest, right: AppManifest) {
  return canonicalJson(left) === canonicalJson(right);
}

export function withCatalogAddedAt<T extends { addedAt: string }>(
  reviewed: T,
  existing: T | undefined,
  addedAt: string,
): T {
  return { ...reviewed, addedAt: existing?.addedAt ?? addedAt };
}

function manifestAppstreamId(manifest: AppManifest) {
  return manifest.appstream.type === "manual"
    ? manifest.appstream.metadata.id
    : manifest.appstream.id;
}

function releaseRepositoryDetail(source: AppManifest["releaseSource"]) {
  return source.type === "feed" ? source.url : source.repository;
}

function manifestDisplayName(slug: string, manifest: AppManifest, fallback?: string) {
  if (manifest.appstream.type === "manual") {
    return manifest.appstream.metadata.name;
  }

  return fallback ?? slug;
}

export function releaseRepositoryKey(source: AppManifest["releaseSource"]) {
  switch (source.type) {
    case "github":
    case "gitlab":
    case "codeberg":
      return `${source.type}:${source.repository.toLowerCase()}`;
    case "feed":
      return `feed:${source.url}`;
  }
}

export function isStaleRelease(publishedAt: string, now = new Date()) {
  const cutoff = new Date(now);

  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);

  return Date.parse(publishedAt) < cutoff.getTime();
}

async function evaluate(
  slug: string,
  app: AnyLinuxApp,
  reviewed: ReviewedManifests,
  existing: Awaited<ReturnType<typeof readExistingCatalog>>,
  addedAt: string,
  now: Date,
): Promise<{ result: ImportResult; manifest?: AppManifest }> {
  const base = { slug, name: app.name, repository: app.repository };
  const existingManifest = existing.manifests.get(slug);
  const reviewError = reviewed.errors.get(slug);

  if (reviewError) {
    return {
      result: {
        ...base,
        status: "skipped",
        reason: "invalid-reviewed-metadata",
        detail: reviewError.slice(0, 500),
      },
    };
  }

  const manifest = reviewed.manifests.get(slug);

  if (!manifest) {
    return {
      result: {
        ...base,
        status: "skipped",
        reason: existingManifest ? "not-in-upstream" : "missing-reviewed-metadata",
      },
    };
  }

  const candidate = withCatalogAddedAt(manifest, existingManifest, addedAt);

  if (existingManifest && sameManifest(existingManifest, candidate)) {
    return { result: { ...base, status: "skipped", reason: "up-to-date" } };
  }

  const manifestId = manifestAppstreamId(manifest);

  if (existingManifest) {
    const existingId = manifestAppstreamId(existingManifest);

    if (existingId.toLowerCase() !== manifestId.toLowerCase()) {
      return {
        result: {
          ...base,
          status: "skipped",
          reason: "slug-conflict",
          detail: `${existingId} is already listed as ${slug}`,
        },
      };
    }
  }

  const owner = existing.appstreamIds.get(manifestId.toLowerCase());

  if (owner !== undefined && owner !== `${slug}.json`) {
    return {
      result: {
        ...base,
        status: "skipped",
        reason: "duplicate-appstream-id",
        detail: manifestId,
      },
    };
  }

  const repository = manifest.releaseSource;
  const repositoryOwner = existing.releaseRepositories.get(releaseRepositoryKey(repository));

  if (repositoryOwner !== undefined && repositoryOwner !== `${slug}.json`) {
    return {
      result: {
        ...base,
        status: "skipped",
        reason: "duplicate-release-repository",
        detail: releaseRepositoryDetail(repository),
      },
    };
  }

  const github = await githubProblem(manifest, now);

  if (github) {
    return {
      result: { ...base, status: "skipped", reason: github.reason, detail: github.detail },
    };
  }

  const media = await mediaProblem(manifest);

  if (media) {
    return {
      result: { ...base, status: "skipped", reason: media.reason, detail: media.detail },
    };
  }

  if (existingManifest) {
    return { result: { ...base, status: "ready", action: "update" }, manifest: candidate };
  }

  return { result: { ...base, status: "ready", action: "add" }, manifest: candidate };
}

function summarise(results: ImportResult[]) {
  const totals: Record<string, number> = {};

  for (const result of results) {
    const key = result.status === "skipped" ? `skipped:${result.reason}` : result.status;

    totals[key] = (totals[key] ?? 0) + 1;
  }

  return totals;
}

async function run(options: Options) {
  const [apps, reviewed, existing] = await Promise.all([
    readAnyLinuxApps(),
    readReviewedManifests(options.slugs),
    readExistingCatalog(),
  ]);

  if (reviewed.errors.size) {
    console.warn(`Reviewed manifests with errors: ${reviewed.errors.size}`);

    for (const [slug, error] of [...reviewed.errors].sort(([left], [right]) =>
      left.localeCompare(right),
    )) {
      console.warn(`  ${slug}: ${error}`);
    }
  }

  const unknown = options.slugs.filter((slug) => !apps.has(slug));

  if (unknown.length) {
    throw new Error(`Unknown AnyLinux applications: ${unknown.join(", ")}`);
  }

  const slugs = options.slugs.length
    ? options.slugs
    : [...apps.keys()].sort((left, right) =>
        apps.get(left)!.name.localeCompare(apps.get(right)!.name),
      );
  const results: ImportResult[] = [];
  const ready: Array<{ slug: string; manifest: AppManifest }> = [];
  const now = new Date();
  const addedAt = now.toISOString().slice(0, 10);

  await forEachConcurrent(slugs, 4, async (slug) => {
    const { result, manifest } = await evaluate(
      slug,
      apps.get(slug)!,
      reviewed,
      existing,
      addedAt,
      now,
    );

    results.push(result);

    if (manifest) {
      ready.push({ slug, manifest });
    }
  });

  ready.sort((left, right) => left.slug.localeCompare(right.slug));

  const claimedIds = new Map<string, string>();
  const claimedRepositories = new Map<string, string>();
  const uniqueReady: typeof ready = [];

  for (const item of ready) {
    const result = results.find((entry) => entry.slug === item.slug);
    const idKey = manifestAppstreamId(item.manifest).toLowerCase();
    const idOwner = claimedIds.get(idKey);

    if (idOwner) {
      if (result) {
        result.status = "skipped";
        result.reason = "duplicate-appstream-id";
        result.detail = `${manifestAppstreamId(item.manifest)} (also in ${idOwner})`;
        delete result.action;
      }

      continue;
    }

    const repositoryKey = releaseRepositoryKey(item.manifest.releaseSource);
    const repositoryOwner = claimedRepositories.get(repositoryKey);

    if (repositoryOwner) {
      if (result) {
        result.status = "skipped";
        result.reason = "duplicate-release-repository";
        result.detail = `${releaseRepositoryDetail(item.manifest.releaseSource)} (also in ${repositoryOwner})`;
        delete result.action;
      }

      continue;
    }

    claimedIds.set(idKey, item.slug);
    claimedRepositories.set(repositoryKey, item.slug);
    uniqueReady.push(item);
  }

  ready.splice(0, ready.length, ...uniqueReady);

  const readySlugs = new Set(ready.map(({ slug }) => slug));
  const deadSlugs = (
    options.slugs.length
      ? options.slugs.filter((slug) => existing.manifests.has(slug) && !readySlugs.has(slug))
      : [...existing.manifests.keys()].filter((slug) => !readySlugs.has(slug))
  ).sort((left, right) => left.localeCompare(right));
  const removals: ImportResult[] = [];

  await forEachConcurrent(deadSlugs, 4, async (slug) => {
    const manifest = existing.manifests.get(slug)!;
    const problem = await githubProblem(manifest, now);

    if (!problem || !isDeadAppReason(problem.reason)) {
      return;
    }

    const result: ImportResult = {
      slug,
      name: manifestDisplayName(slug, manifest, apps.get(slug)?.name),
      repository: releaseRepositoryDetail(manifest.releaseSource),
      status: options.write ? "removed" : "ready",
      reason: problem.reason,
      detail: problem.detail,
    };

    if (!options.write) {
      result.action = "remove";
    } else {
      try {
        await unlink(resolve("apps", `${slug}.json`));
      } catch (error) {
        result.status = "skipped";
        result.reason = "remove-failed";
        result.detail = errorMessage(error);
      }
    }

    removals.push(result);
  });

  for (const removal of removals) {
    const index = results.findIndex((entry) => entry.slug === removal.slug);

    if (index >= 0) {
      results[index] = removal;
    } else {
      results.push(removal);
    }
  }

  let written = 0;

  for (const item of ready) {
    if (!options.write || written >= options.limit) {
      break;
    }

    const result = results.find((entry) => entry.slug === item.slug);

    try {
      await writeJsonAtomic(pathToFileURL(resolve("apps", `${item.slug}.json`)), item.manifest);
      written++;

      if (result) {
        result.status = "written";
      }
    } catch (error) {
      if (result) {
        result.status = "skipped";
        result.reason = "write-failed";
        result.detail = errorMessage(error);
      }
    }
  }

  const totals = summarise(results);
  const additions = results.filter((result) => result.action === "add").length;
  const updates = results.filter((result) => result.action === "update").length;
  const readyRemovals = results.filter(
    (result) => result.status === "ready" && result.action === "remove",
  ).length;
  const removed = results.filter((result) => result.status === "removed");

  console.log(`Candidates: ${slugs.length}`);
  console.log(`Ready additions: ${additions}`);
  console.log(`Ready updates: ${updates}`);
  console.log(`Ready removals: ${readyRemovals}`);
  console.log(`Written manifests: ${written}`);
  console.log(`Removed manifests: ${removed.length}`);
  console.log("Skip reasons:");

  for (const [reason, count] of Object.entries(totals)
    .filter(([key]) => key.startsWith("skipped:"))
    .sort((left, right) => right[1] - left[1])) {
    console.log(`  ${reason.replace("skipped:", "")}: ${count}`);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    options: { write: options.write, limit: options.limit },
    totals,
    written: results
      .filter((result) => result.status === "written")
      .map(({ slug, name, action }) => ({
        slug,
        name,
        action,
      })),
    removed: removed.map(({ slug, name, reason, detail }) => ({
      slug,
      name,
      reason,
      ...(detail ? { detail } : {}),
    })),
    ready: results
      .filter((result) => result.status === "ready")
      .map(({ slug, name }) => ({
        slug,
        name,
      })),
    skipped: results
      .filter((result) => result.status === "skipped")
      .map(({ slug, name, reason, detail }) => ({
        slug,
        name,
        reason,
        ...(detail ? { detail } : {}),
      })),
  };

  if (options.report) {
    await writeJsonAtomic(pathToFileURL(resolve(options.report)), report);
  }

  if (!options.write && ready.length) {
    console.log(
      `\nRun again with --write to write up to ${Math.min(options.limit, ready.length)} manifest files.`,
    );
  }

  if (!options.write && readyRemovals) {
    console.log("\nRun again with --write to remove dead applications.");
  }
}

async function main() {
  const arguments_ = process.argv.slice(2);
  let options: Options | undefined;

  try {
    options = readOptions(arguments_);
    await run(options);
  } catch (error) {
    console.error(`AnyLinux import failed: ${errorMessage(error)}`);

    if (error instanceof Error && error.stack) {
      console.error(error.stack);
    }

    const report = options?.report ?? reportOption(arguments_);

    if (report) {
      await writeJsonAtomic(pathToFileURL(resolve(report)), {
        generatedAt: new Date().toISOString(),
        options: options ? { write: options.write, limit: options.limit } : {},
        error: errorMessage(error),
        totals: {},
        written: [],
        removed: [],
        ready: [],
        skipped: [],
      });
    }

    throw error;
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch {
    process.exitCode = 1;
  }
}
