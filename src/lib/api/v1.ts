import { createApiResources } from "#lib/api/resources";
import { createApiVersion } from "#lib/api/version";
import { isSandboxV1Policy, projectSandboxV1 } from "#pipeline/sandbox";
import { sandboxV1Schema } from "#pipeline/sandbox-v1";

const version = "v1";
const resources = createApiResources({
  basePath: `/api/${version}`,
  filter: (app) => isSandboxV1Policy(app.sandbox),
  projectSandbox: (policy) => {
    const sandbox = projectSandboxV1(policy);

    if (!sandbox) {
      throw new Error("Cannot publish a non-v1 sandbox policy in API v1");
    }

    return sandbox;
  },
});

export const apiV1 = createApiVersion({
  version,
  sandbox: sandboxV1Schema,
  resources,
});
