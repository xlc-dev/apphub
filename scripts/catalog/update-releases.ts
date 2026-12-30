import { printRefreshNetworkSummary } from "#pipeline/network";
import { writeCatalogSnapshot } from "#pipeline/snapshot";
import { generateReleases } from "#pipeline/update-releases";

try {
  await generateReleases(undefined, process.argv.slice(2));
  await writeCatalogSnapshot();
} finally {
  await printRefreshNetworkSummary();
}
