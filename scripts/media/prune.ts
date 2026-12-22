import { pruneGitHubMedia } from "#scripts/media/publish";

const repository = process.env.APPHUB_ASSET_REPOSITORY ?? process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;

if (!repository) {
  throw new Error("APPHUB_ASSET_REPOSITORY or GITHUB_REPOSITORY is required");
}
if (!token) {
  throw new Error("GITHUB_TOKEN is required");
}

const deleted = await pruneGitHubMedia({
  apiUrl: process.env.GITHUB_API_URL ?? "https://api.github.com",
  repository,
  token,
});

console.log(`Deleted ${deleted} legacy media tags.`);
