import { readFile } from "node:fs/promises";

import { githubMediaMapSchema } from "#catalog/github-publication";
import { pruneGitHubMedia } from "#scripts/media/publish";

const repository = process.env.APPHUB_ASSET_REPOSITORY ?? process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;

if (!repository) {
  throw new Error("APPHUB_ASSET_REPOSITORY or GITHUB_REPOSITORY is required");
}
if (!token) {
  throw new Error("GITHUB_TOKEN is required");
}

const mapping = githubMediaMapSchema.parse(
  JSON.parse(await readFile(new URL("../../.generated/media-map.json", import.meta.url), "utf8")),
);
const deleted = await pruneGitHubMedia(mapping, {
  apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com",
  repository,
  token,
});

console.log(`Deleted ${deleted} unreferenced media releases.`);
