import { generateCatalog } from "#pipeline/generate";
import { printRefreshNetworkSummary } from "#pipeline/network";
import { writeCatalogSnapshot } from "#pipeline/snapshot";

function requestedSlugsFromArguments(args: string[]) {
  return args.filter((argument) => argument !== "--");
}

try {
  await generateCatalog({ requestedSlugs: requestedSlugsFromArguments(process.argv.slice(2)) });
  await writeCatalogSnapshot();
} finally {
  await printRefreshNetworkSummary();
}
