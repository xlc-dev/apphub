import { z } from "zod";

import { parseDescription, projectLinks } from "#pipeline/appstream";
import { developerUrl } from "#pipeline/developer";
import { readResponse, safeFetch } from "#pipeline/http";
import { appstreamMetadataSchema } from "#pipeline/schema";

const flathubSchema = z.object({
  id: z.string(),
  name: z.string(),
  summary: z.string(),
  description: z.string(),
  developer_name: z.string(),
  project_license: z.string(),
  categories: z.array(z.string()),
  keywords: z.array(z.string()).nullish(),
  mimetypes: z.array(z.string()).nullish(),
  urls: z.object({
    homepage: z.string(),
    vcs_browser: z.string().nullish(),
    bugtracker: z.string().nullable().optional(),
    help: z.string().nullable().optional(),
    contact: z.string().nullable().optional(),
    donation: z.string().nullable().optional(),
    translate: z.string().nullable().optional(),
    contribute: z.string().nullable().optional(),
    faq: z.string().nullable().optional(),
  }),
  content_rating_details: z
    .record(
      z.string(),
      z.object({
        minimumAgeText: z.string(),
        minimumAge: z.number().int().nonnegative(),
        categories: z.array(
          z.object({ level: z.string(), description: z.string().nullable(), id: z.string() }),
        ),
      }),
    )
    .nullish(),
  icon: z.string(),
  screenshots: z.array(
    z.object({
      default: z.boolean().nullish(),
      caption: z.string().nullish(),
      sizes: z.array(
        z.object({
          src: z.string(),
          width: z.string(),
          height: z.string(),
        }),
      ),
    }),
  ),
});

interface FlathubMedia {
  icon: string;
  screenshots: Array<{
    caption: string;
    source: string | undefined;
  }>;
}

export function readFlathubAppstream(value: unknown) {
  const app = flathubSchema.parse(value);
  const ratings = app.content_rating_details ?? {};
  const rating = ratings.en_US ?? Object.values(ratings)[0];
  const warnings = rating?.categories.flatMap(({ level, description }) =>
    level !== "none" && description ? [description] : [],
  );
  const links = projectLinks(app.urls);
  return appstreamMetadataSchema.parse({
    id: app.id,
    name: app.name,
    summary: app.summary,
    description: parseDescription(app.description),
    projectLicense: app.project_license,
    developer: {
      name: app.developer_name,
      url: developerUrl(app.urls.vcs_browser ?? undefined, app.urls.homepage),
    },
    homepage: app.urls.homepage,
    ...(app.urls.vcs_browser ? { repository: app.urls.vcs_browser } : {}),
    ...(links ? { links } : {}),
    ...(rating
      ? {
          contentRating: {
            label: rating.minimumAgeText,
            minimumAge: rating.minimumAge,
            ...(warnings?.length ? { warnings } : {}),
          },
        }
      : {}),
    ...(app.keywords?.length ? { keywords: app.keywords } : {}),
    categories: app.categories,
    ...(app.mimetypes?.length ? { mimeTypes: app.mimetypes } : {}),
  });
}

export function readFlathubAssets(value: unknown): FlathubMedia {
  const app = flathubSchema.parse(value);

  return {
    icon: app.icon,
    screenshots: app.screenshots
      .toSorted((left, right) => Number(right.default) - Number(left.default))
      .slice(0, 10)
      .map((screenshot) => ({
        caption: screenshot.caption?.trim() ? screenshot.caption : `${app.name} screenshot`,
        source:
          screenshot.sizes.find(({ src }) => src.includes("_orig."))?.src ??
          screenshot.sizes.toSorted(
            (left, right) =>
              Number(right.width) * Number(right.height) - Number(left.width) * Number(left.height),
          )[0]?.src,
      })),
  };
}

async function fetchFlathubAppstream(id: string, label: string) {
  const url = new URL(`https://flathub.org/api/v2/appstream/${encodeURIComponent(id)}`);

  url.searchParams.set("locale", "en");
  const response = await safeFetch(url.toString(), { signal: AbortSignal.timeout(30_000) });

  if (!response.ok) {
    throw new Error(`${label}: AppStream request failed with HTTP ${response.status}`);
  }

  return JSON.parse(
    (await readResponse(response, 2 * 1024 * 1024, id)).toString("utf8"),
  ) as unknown;
}

export async function readFlathubSource(id: string, label: string) {
  const source = await fetchFlathubAppstream(id, label);
  const metadata = readFlathubAppstream(source);
  const media = readFlathubAssets(source);

  if (metadata.id !== id) {
    throw new Error(`${label}: AppStream response has the wrong application id`);
  }

  return { metadata, media };
}
