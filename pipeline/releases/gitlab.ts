import { z } from "zod";

import { selectAssets } from "#pipeline/artifacts";
import { getJson, getPages, releaseListJsonSizeLimit } from "#pipeline/releases/http";
import {
  type SourceRelease,
  normalizeDate,
  releaseNotes,
  selectCurrent,
  tagFilter,
} from "#pipeline/releases/model";
import { type App, type ReleaseLock, httpsUrlSchema } from "#pipeline/schema";

const releaseSchema = z.object({
  tag_name: z.string().min(1),
  released_at: z.iso.datetime({ offset: true }),
  upcoming_release: z.boolean().optional(),
  description: z.string().nullable().optional(),
  _links: z.object({ self: httpsUrlSchema }),
  assets: z.object({
    links: z.array(
      z.object({
        id: z.union([z.string(), z.number().int()]).optional(),
        name: z.string().min(1),
        direct_asset_url: httpsUrlSchema,
      }),
    ),
  }),
});

const projectSchema = z.object({
  id: z.union([z.string(), z.number().int()]),
  web_url: httpsUrlSchema,
  namespace: z.object({ id: z.union([z.string(), z.number().int()]) }),
});

type GitLabRelease = z.infer<typeof releaseSchema>;

function repository(app: App) {
  if (app.releaseSource.type === "gitlab") {
    return app.releaseSource;
  }

  throw new Error("Expected a GitLab source");
}

export function gitlabSourceReleases(app: App, lock: ReleaseLock, releases: GitLabRelease[]) {
  const source = repository(app);
  const includeTag = tagFilter(source.tags);
  const ordered = releases
    .filter(({ tag_name }) => includeTag(tag_name))
    .sort((left, right) => right.released_at.localeCompare(left.released_at));

  const current = selectCurrent(
    ordered.map((release) => ({
      version: release.tag_name,
      publishedAt: normalizeDate(release.released_at),
      page: release._links.self,
      artifacts: [],
    })),
    lock,
    source.repository,
  );

  const versions = new Set(current.map(({ version }) => version));

  return ordered
    .filter((release) => versions.has(release.tag_name))
    .map((release): SourceRelease => {
      const notes = releaseNotes(release.description);

      return {
        version: release.tag_name,
        publishedAt: normalizeDate(release.released_at),
        page: release._links.self,
        ...(notes ? { notes } : {}),
        artifacts: selectAssets(app, release.assets.links).map(({ architecture, asset }) => {
          return {
            architecture,
            name: asset.name,
            url: asset.direct_asset_url,
            ...(asset.id !== undefined ? { assetId: String(asset.id) } : {}),
          };
        }),
      };
    });
}

export async function fetchGitLabReleases(app: App, lock: ReleaseLock) {
  const source = repository(app);
  const project = encodeURIComponent(source.repository);
  const [projectData, releases] = await Promise.all([
    getJson(`https://gitlab.com/api/v4/projects/${project}`),
    getPages(
      z.array(releaseSchema),
      (page) => `https://gitlab.com/api/v4/projects/${project}/releases?per_page=100&page=${page}`,
      100,
      { sizeLimit: releaseListJsonSizeLimit },
    ),
  ]);
  const identity = projectSchema.parse(projectData);
  const projectId = String(identity.id);

  return {
    source: {
      provider: "gitlab" as const,
      projectId,
      ownerId: String(identity.namespace.id),
      sourceUrl: identity.web_url,
    },
    releases: gitlabSourceReleases(
      app,
      lock,
      releases.filter((release) => !release.upcoming_release),
    ),
  };
}
