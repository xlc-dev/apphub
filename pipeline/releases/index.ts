import { needsArtifactInspection } from "#pipeline/artifacts";
import { fetchFeedReleases } from "#pipeline/releases/feed";
import { fetchForgeDownloadTotal, fetchForgeReleases } from "#pipeline/releases/forge";
import { fetchGitLabReleases } from "#pipeline/releases/gitlab";
import type { App, ReleaseLock } from "#pipeline/schema";

export function fetchSourceReleases(app: App, lock: ReleaseLock) {
  switch (app.releaseSource.type) {
    case "github":
    case "codeberg":
      return fetchForgeReleases(app, lock);
    case "gitlab":
      return fetchGitLabReleases(app, lock);
    case "feed":
      return fetchFeedReleases(
        app,
        lock,
        needsArtifactInspection(lock) ? undefined : app.provenance.releaseSource.validator,
      );
  }
}

export function fetchDownloadTotal(app: App) {
  switch (app.releaseSource.type) {
    case "github":
    case "codeberg":
      return fetchForgeDownloadTotal(app);
    case "gitlab":
    case "feed":
      return undefined;
  }
}
