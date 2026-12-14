import { readFile, readdir } from "node:fs/promises";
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
  status: "ready" | "written" | "skipped";
  action?: "add" | "update";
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

async function fetchJson<T>(url: string, schema: z.ZodType<T>) {
  const response = await safeFetch(url, {
    headers: requestHeaders,
    signal: AbortSignal.timeout(requestTimeout),
  });

  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }

  const bytes = await readResponse(response, jsonSizeLimit, url);

  return schema.parse(JSON.parse(bytes.toString("utf8")));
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
  const { tree } = await fetchJson(reviewedTreeUrl, treeSchema);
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
  const manifests = new Map<string, AppManifest>();

  for (const file of files) {
    const value = JSON.parse(await readFile(`apps/${file}`, "utf8")) as unknown;
    const parsed = appManifestSchema.safeParse(value);

    if (!parsed.success) {
      throw new Error(`apps/${file}: ${formatIssues(parsed.error)}`);
    }

    const slug = file.slice(0, -".json".length);
    const id =
      parsed.data.appstream.type === "manual"
        ? parsed.data.appstream.metadata.id
        : parsed.data.appstream.id;

    appstreamIds.set(id.toLowerCase(), file);
    manifests.set(slug, parsed.data);
  }

  return { appstreamIds, manifests };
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

async function evaluate(
  slug: string,
  app: AnyLinuxApp,
  reviewed: ReviewedManifests,
  existing: Awaited<ReturnType<typeof readExistingCatalog>>,
  addedAt: string,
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

  const problem = await mediaProblem(manifest);

  if (problem) {
    return {
      result: { ...base, status: "skipped", reason: problem.reason, detail: problem.detail },
    };
  }

  if (manifest.releaseSource.type === "github") {
    const repository = manifest.releaseSource.repository;

    if (!(await respondOk(`https://github.com/${repository}`))) {
      return {
        result: {
          ...base,
          status: "skipped",
          reason: "missing-release-repository",
          detail: repository,
        },
      };
    }

    if (!(await respondOk(`https://github.com/${repository}/releases/latest`))) {
      return {
        result: { ...base, status: "skipped", reason: "no-stable-release", detail: repository },
      };
    }
  }

  const manifestId =
    manifest.appstream.type === "manual" ? manifest.appstream.metadata.id : manifest.appstream.id;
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

  const candidate = withCatalogAddedAt(manifest, existingManifest, addedAt);

  if (existingManifest) {
    if (sameManifest(existingManifest, candidate)) {
      return { result: { ...base, status: "skipped", reason: "up-to-date" } };
    }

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
  const addedAt = new Date().toISOString().slice(0, 10);

  await forEachConcurrent(slugs, 4, async (slug) => {
    const { result, manifest } = await evaluate(slug, apps.get(slug)!, reviewed, existing, addedAt);

    results.push(result);

    if (manifest) {
      ready.push({ slug, manifest });
    }
  });

  ready.sort((left, right) => left.slug.localeCompare(right.slug));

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

  console.log(`Candidates: ${slugs.length}`);
  console.log(`Ready additions: ${additions}`);
  console.log(`Ready updates: ${updates}`);
  console.log(`Written manifests: ${written}`);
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
