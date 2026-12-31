import { readFile } from "node:fs/promises";

import {
  fetchRepositoryStars,
  repositoryStarEtagsSchema,
  repositoryStarRequest,
  repositoryStarsSchema,
} from "#lib/catalog/repository-stars";
import { forEachConcurrent } from "#pipeline/concurrency";
import { sortRecord, writeJsonAtomic } from "#pipeline/files";
import { printRefreshNetworkSummary } from "#pipeline/network";
import {
  classifyRefreshError,
  isRefreshDue,
  refreshEveryHours,
  refreshFailed,
  refreshSucceeded,
  retryRefresh,
} from "#pipeline/refresh";
import { writeCatalogSnapshot } from "#pipeline/snapshot";
import { readApps } from "#pipeline/storage";

const starsUrl = new URL("../../.generated/stars.json", import.meta.url);
const etagsUrl = new URL("../../.generated/star-etags.json", import.meta.url);
const previous = repositoryStarsSchema.parse(JSON.parse(await readFile(starsUrl, "utf8")));
const previousEtags = repositoryStarEtagsSchema.parse(JSON.parse(await readFile(etagsUrl, "utf8")));

const entries = await readApps();
const stars: Record<string, number> = {};
const refresh: typeof previous.refresh = {};
const etags: Record<string, string> = {};
const refreshTime = new Date();
const forceRefresh =
  process.env.FORCE_REFRESH === "1" || process.env.GITHUB_EVENT_NAME === "workflow_dispatch";

await forEachConcurrent(entries, 4, async ({ slug, app }) => {
  if (!app.repository) {
    return;
  }

  const repository = app.repository;

  if (!repositoryStarRequest(repository)) {
    return;
  }

  if (previous.values[slug] !== undefined) {
    stars[slug] = previous.values[slug];
  }

  const previousState = previous.refresh[slug];

  if (!forceRefresh && !isRefreshDue(previousState, refreshEveryHours.statistics, refreshTime)) {
    refresh[slug] = previousState!;

    if (previousEtags[slug]) {
      etags[slug] = previousEtags[slug];
    }

    return;
  }

  try {
    const result = await retryRefresh(() =>
      fetchRepositoryStars(repository, process.env.GITHUB_TOKEN, previousEtags[slug]),
    );

    if (!result) {
      return;
    }

    const count = result.count ?? previous.values[slug];

    if (count !== undefined) {
      stars[slug] = count;
    }

    if (result.etag) {
      etags[slug] = result.etag;
    }

    refresh[slug] = refreshSucceeded(new Date().toISOString());
  } catch (error) {
    console.warn(`${slug}: could not fetch repository stars: ${String(error)}`);
    const category = classifyRefreshError(error);

    refresh[slug] = refreshFailed(previousState, new Date().toISOString(), category);

    if (previousEtags[slug]) {
      etags[slug] = previousEtags[slug];
    }
  }
});

await writeJsonAtomic(starsUrl, {
  values: sortRecord(stars),
  refresh: sortRecord(refresh),
});
await writeJsonAtomic(etagsUrl, sortRecord(etags));
console.log(`Wrote ${Object.keys(stars).length} repository star counts`);

if (import.meta.main) {
  await writeCatalogSnapshot();
  await printRefreshNetworkSummary();
}
