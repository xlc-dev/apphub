import { createApiResources } from "#lib/api/resources";
import { createApiVersion } from "#lib/api/version";
import { publishedSandbox, publishedSandboxSchema } from "#pipeline/sandbox";

const version = "v2";
const resources = createApiResources({
  basePath: `/api/${version}`,
  projectSandbox: publishedSandbox,
});

export const apiV2 = createApiVersion({
  version,
  sandbox: publishedSandboxSchema,
  resources,
});
