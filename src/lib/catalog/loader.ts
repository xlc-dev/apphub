import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { z } from "zod";

import {
  type CatalogApp,
  type CatalogAppResource,
  catalogAppResourceSchema,
  catalogAppSchema,
} from "#lib/catalog/model";
import { getRepositoryStarData } from "#lib/catalog/repository-stars";
import { mediaUrl } from "#lib/site/media";
import { downloadCounts, downloadHistorySchema, latestDownloadDate } from "#pipeline/downloads";
import { imageType } from "#pipeline/media";
import { catalogStatus } from "#pipeline/refresh";
import { readCatalogSnapshot } from "#pipeline/snapshot";
import { readApps } from "#pipeline/storage";
import { readRevokedHashes } from "#pipeline/tuf/revocations";

const downloadsUrl = pathToFileURL(`${process.cwd()}/.generated/downloads.json`);
const githubNoreplySuffix = "@users.noreply.github.com";

let appsPromise: Promise<CatalogApp[]> | undefined;
let downloadHistoryPromise: Promise<z.infer<typeof downloadHistorySchema>> | undefined;
let resourcesPromise: Promise<CatalogAppResource[]> | undefined;
const snapshot = await readCatalogSnapshot();
const snapshotTime = new Date(snapshot.generatedAt);
const collator = new Intl.Collator("en");

export function getCatalogSnapshot() {
  return snapshot;
}

export function getCatalogSnapshotTime() {
  return snapshotTime;
}

function githubLogin(email: string) {
  if (!email.endsWith(githubNoreplySuffix)) {
    return undefined;
  }

  const local = email.slice(0, -githubNoreplySuffix.length);
  const login = local.slice(local.lastIndexOf("+") + 1);

  return /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(login) ? login : undefined;
}

function manifestSubmitter(slug: string) {
  try {
    const authors = execFileSync(
      "git",
      ["log", "--diff-filter=A", "--reverse", "--format=%ae", "--", `apps/${slug}.json`],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 2000,
      },
    );

    for (const line of authors.split("\n")) {
      const login = githubLogin(line.trim());

      if (login) {
        return { name: login, url: `https://github.com/${login}` };
      }
    }
  } catch {
    return undefined;
  }

  return undefined;
}

async function loadApps() {
  const [entries, revoked] = await Promise.all([readApps(), readRevokedHashes()]);
  const apps = entries
    .map(({ slug, iconFile, app, lock }) => {
      const { assets: _assets, releaseSource: _releaseSource, ...manifest } = app;
      const submittedBy = app.submittedBy ?? manifestSubmitter(slug);
      const { validator: _metadataValidator, ...metadataProvenance } = app.provenance.metadata;
      const { validator: _releaseValidator, ...releaseProvenance } = app.provenance.releaseSource;

      const refreshStatus = catalogStatus(
        app.provenance.refresh.metadata,
        app.provenance.refresh.releases,
        snapshotTime,
      );
      const isRevoked = lock.releases.some((release) =>
        release.artifacts.some(({ sha256 }) => revoked.has(sha256)),
      );
      const status = isRevoked ? "revoked" : refreshStatus;
      const mayInstall = status === "current" || status === "stale";
      const releases = lock.releases.map((release) => ({
        ...release,
        artifacts: release.artifacts.map((artifact) => ({
          ...artifact,
          installable: Boolean(artifact.inspection) && mayInstall && !revoked.has(artifact.sha256),
        })),
      }));

      return {
        ...manifest,
        ...(submittedBy ? { submittedBy } : {}),
        slug,
        icon: {
          ...app.icon,
          url: mediaUrl(iconFile),
          type: imageType(iconFile),
        },
        screenshots: app.screenshots.map(({ file, ...screenshot }) => ({
          ...screenshot,
          url: mediaUrl(file),
          type: imageType(file),
        })),
        releases,
        provenance: {
          ...app.provenance,
          metadata: metadataProvenance,
          releaseSource: releaseProvenance,
        },
        status,
      };
    })
    .sort(
      (left, right) =>
        collator.compare(left.name, right.name) || collator.compare(left.slug, right.slug),
    );

  return z.array(catalogAppSchema).parse(apps);
}

export function getApps() {
  return (appsPromise ??= loadApps());
}

async function loadDownloadHistory() {
  const data = await readFile(downloadsUrl, "utf8");

  return downloadHistorySchema.parse(JSON.parse(data));
}

export function getDownloadHistory() {
  return (downloadHistoryPromise ??= loadDownloadHistory());
}

export async function getAppDownloads(appId: string) {
  return downloadCounts(await getDownloadHistory())?.[appId];
}

async function loadCatalogApps() {
  const [apps, history, stars] = await Promise.all([
    getApps(),
    getDownloadHistory(),
    getRepositoryStarData(),
  ]);
  const week = downloadCounts(history, 7);
  const month = downloadCounts(history, 30);
  const allTime = downloadCounts(history);
  const updatedAt = latestDownloadDate(history);

  return z.array(catalogAppResourceSchema).parse(
    apps.map((app) => ({
      ...app,
      statistics: {
        stars: stars.values[app.slug] ?? null,
        downloads: {
          updatedAt,
          week: week?.[app.id] ?? null,
          month: month?.[app.id] ?? null,
          allTime: allTime?.[app.id] ?? null,
        },
        refresh: {
          downloads: history.refresh[app.id],
          stars: stars.refresh[app.slug],
        },
      },
    })),
  );
}

export function getCatalogApps() {
  return (resourcesPromise ??= loadCatalogApps());
}
