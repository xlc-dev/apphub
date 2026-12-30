import { readFile } from "node:fs/promises";

import { apiVersions } from "#lib/api";
import { mediaTagSchema } from "#pipeline/github-publication";

const repository = process.env.APPHUB_ASSET_REPOSITORY ?? "xlc-dev/apphub";

if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
  throw new Error("APPHUB_ASSET_REPOSITORY must be an owner/repository name");
}

const latestApiVersion = apiVersions
  .map(({ version }) => version)
  .sort((left, right) => Number(left.slice(1)) - Number(right.slice(1)))
  .at(-1);

if (!latestApiVersion) {
  throw new Error("No API versions are registered");
}

const escapedRepository = repository.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mediaUrlPattern = new RegExp(
  `https://github\\.com/${escapedRepository}/releases/download/([^/"]+)/[a-f0-9]{64}\\.webp`,
  "g",
);
const apps = await readFile(`dist/api/${latestApiVersion}/apps.json`, "utf8");
const tags = [...apps.matchAll(mediaUrlPattern)].map((match) => match[1]!);

if (!tags.length) {
  throw new Error("API does not reference GitHub Release media");
}
if (!tags.every((tag) => mediaTagSchema.safeParse(tag).success)) {
  throw new Error("API references unsupported GitHub Release media");
}

console.log("Validated GitHub Release media.");
