import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createApiSchemas } from "#lib/api/schema";
import { publishedSandboxSchema } from "#pipeline/sandbox";

const schemas = createApiSchemas({ version: "v2", sandbox: publishedSandboxSchema });
const apiAppDetailSchema = schemas.appDetail;
const apiMetadataV2Schema = schemas.metadata;
const apiV2JsonSchema = schemas.jsonSchema;

describe("API v2 contract", () => {
  test("publishes the resource union as JSON Schema", () => {
    assert.equal(apiV2JsonSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.equal(apiV2JsonSchema.title, "AppHub API v2");
    assert.equal(apiV2JsonSchema.anyOf?.length, 8);
    assert.equal(apiMetadataV2Schema.shape.version.value, "v2");
  });

  test("publishes versioned sandbox policies without tying the envelope to one policy shape", () => {
    const sandbox = apiAppDetailSchema.shape.app.shape.sandbox;

    assert.equal(sandbox, publishedSandboxSchema);
    assert.deepEqual(sandbox.keyof().options.sort(), ["policy", "version"]);

    assert.equal(
      publishedSandboxSchema.safeParse({
        version: 2,
        policy: {
          network: "none",
          devices: [{ category: "hidraw", vendorId: "1532" }],
        },
      }).success,
      true,
    );
    assert.equal(
      publishedSandboxSchema.safeParse({
        version: 3,
        policy: { futureField: true },
      }).success,
      true,
    );
    assert.equal(publishedSandboxSchema.safeParse({ version: 0, policy: {} }).success, false);
  });
});
