import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import { createApiSchemas } from "#lib/api/schema";
import { publishedSandboxSchema } from "#pipeline/sandbox";
import {
  namedFilesystemLocations as sandboxV1FilesystemLocations,
  sandboxV1PolicySchema,
  sandboxV1Schema,
} from "#pipeline/sandbox-v1";
import {
  namedFilesystemLocations as sandboxV2FilesystemLocations,
  sandboxV2PolicySchema,
  sandboxV2Schema,
} from "#pipeline/sandbox-v2";
import { trustedCatalogV1Schema } from "#pipeline/tuf/catalog-v1";
import { trustedCatalogV2Schema } from "#pipeline/tuf/catalog-v2";
import { trustedCatalogContracts } from "#pipeline/tuf/catalogs";

interface JsonSchemaShape {
  anyOf?: JsonSchemaShape[];
  enum?: string[];
  properties?: Record<string, JsonSchemaShape>;
  required?: string[];
}

function jsonShape(schema: z.ZodType) {
  return z.toJSONSchema(schema, {
    target: "draft-2020-12",
  }) as unknown as JsonSchemaShape;
}

function fields(schema: z.ZodType) {
  return Object.keys(jsonShape(schema).properties ?? {}).sort();
}

function requiredFields(schema: z.ZodType) {
  const shape = jsonShape(schema);

  return [...(shape.required ?? [])].sort();
}

function options(schema: { options: readonly string[] }) {
  return [...schema.options].sort();
}

const apiDetailFields = [
  "addedAt",
  "categories",
  "contentRating",
  "description",
  "developer",
  "homepage",
  "icon",
  "id",
  "keywords",
  "latestRelease",
  "links",
  "mimeTypes",
  "name",
  "origin",
  "projectLicense",
  "provenance",
  "repository",
  "sandbox",
  "screenshots",
  "slug",
  "statistics",
  "status",
  "submittedBy",
  "summary",
  "url",
  "webUrl",
];

const apiDetailRequiredFields = [
  "addedAt",
  "categories",
  "description",
  "developer",
  "homepage",
  "icon",
  "id",
  "latestRelease",
  "name",
  "origin",
  "projectLicense",
  "provenance",
  "sandbox",
  "screenshots",
  "slug",
  "statistics",
  "status",
  "summary",
  "url",
  "webUrl",
];

const apiSummaryFields = [
  "addedAt",
  "categories",
  "icon",
  "id",
  "latestRelease",
  "name",
  "origin",
  "projectLicense",
  "slug",
  "statistics",
  "status",
  "summary",
  "url",
  "webUrl",
];

const apiReleaseFields = ["artifacts", "notes", "page", "publishedAt", "releaseId", "version"];

const apiArtifactFields = [
  "architecture",
  "assetId",
  "capabilities",
  "checksumEvidence",
  "inspection",
  "installable",
  "name",
  "sha256",
  "signatures",
  "size",
  "url",
];

const apiArtifactRequiredFields = [
  "architecture",
  "capabilities",
  "installable",
  "name",
  "sha256",
  "size",
  "url",
];

const archiveFields = ["blockSize", "bytesUsed", "format", "inodes", "offset"];
const archiveRequiredFields = ["bytesUsed", "format", "offset"];

function summaryPageSample(version: "v1" | "v2") {
  return {
    revision: "a".repeat(64),
    generatedAt: "2026-01-01T00:00:00.000Z",
    pagination: {
      page: 1,
      pageSize: 50,
      totalItems: 1,
      totalPages: 1,
      previous: null,
      next: null,
    },
    items: [
      {
        id: "org.example.App",
        slug: "example",
        name: "Example",
        summary: "Example app",
        projectLicense: "MIT",
        addedAt: "2026-01-01",
        categories: ["Utility"],
        icon: {
          source: "https://example.com/icon.png",
          url: "/media/icon.webp",
          type: "image/webp",
        },
        status: "current",
        origin: "third-party",
        statistics: {
          stars: null,
          downloads: {
            updatedAt: null,
            week: null,
            month: null,
            allTime: null,
          },
        },
        latestRelease: null,
        url: `/api/${version}/apps/org.example.App.json`,
        webUrl: "/apps/example/",
      },
    ],
  };
}

function assertApiContract(schemas: ReturnType<typeof createApiSchemas>, version: "v1" | "v2") {
  const app = schemas.appDetail.shape.app;
  const summary = schemas.summaryPage.shape.items.element;
  const release = app.shape.latestRelease.unwrap();
  const artifact = release.shape.artifacts.element;
  const inspection = artifact.shape.inspection.unwrap();
  const archive = inspection.shape.archive;

  assert.deepEqual(fields(schemas.appDetail), ["app", "generatedAt", "revision"]);
  assert.deepEqual(fields(schemas.summaryPage), ["generatedAt", "items", "pagination", "revision"]);
  assert.deepEqual(fields(schemas.filteredPage), [
    "filter",
    "generatedAt",
    "items",
    "pagination",
    "revision",
  ]);
  assert.deepEqual(fields(schemas.newPage), [
    "generatedAt",
    "items",
    "pagination",
    "revision",
    "windowDays",
  ]);
  assert.deepEqual(fields(schemas.rankingPage), [
    "generatedAt",
    "items",
    "pagination",
    "period",
    "revision",
  ]);
  assert.deepEqual(fields(schemas.categoryList), ["generatedAt", "items", "revision"]);
  assert.deepEqual(fields(schemas.architectureList), ["generatedAt", "items", "revision"]);
  assert.deepEqual(fields(schemas.metadata), [
    "counts",
    "freshness",
    "generatedAt",
    "revision",
    "version",
  ]);

  assert.deepEqual(fields(app), apiDetailFields);
  assert.deepEqual(requiredFields(app), apiDetailRequiredFields);
  assert.deepEqual(fields(summary), apiSummaryFields);
  assert.deepEqual(requiredFields(summary), apiSummaryFields);
  assert.deepEqual(fields(release), apiReleaseFields);
  assert.deepEqual(requiredFields(release), ["artifacts", "page", "publishedAt", "version"]);
  assert.deepEqual(fields(artifact), apiArtifactFields);
  assert.deepEqual(requiredFields(artifact), apiArtifactRequiredFields);
  assert.deepEqual(fields(inspection), [
    "archive",
    "elfClass",
    "elfMachine",
    "format",
    "runtimeType",
  ]);
  assert.deepEqual(fields(archive), archiveFields);
  assert.deepEqual(requiredFields(archive), archiveRequiredFields);
  assert.deepEqual(fields(schemas.summaryPage.shape.pagination), [
    "next",
    "page",
    "pageSize",
    "previous",
    "totalItems",
    "totalPages",
  ]);
  assert.deepEqual(
    fields(schemas.appDetail.shape.app.shape.sandbox),
    version === "v1"
      ? [
          "audio",
          "devices",
          "display",
          "filesystem",
          "ipc",
          "network",
          "processes",
          "sessionBus",
          "systemBus",
        ]
      : ["policy", "version"],
  );
  assert.equal(schemas.metadata.shape.version.value, version);

  const sample = summaryPageSample(version);

  assert.deepEqual(schemas.summaryPage.parse(sample), sample);
}

describe("published API contracts", () => {
  test("pins API v1", () => {
    assertApiContract(createApiSchemas({ version: "v1", sandbox: sandboxV1Schema }), "v1");
  });

  test("pins API v2", () => {
    assertApiContract(createApiSchemas({ version: "v2", sandbox: publishedSandboxSchema }), "v2");
  });
});

describe("published catalog contracts", () => {
  const catalogFields = ["apps", "generatedAt", "revision", "version"];
  const appFields = ["id", "publisher", "release", "sandbox", "slug", "status"];
  const releaseFields = ["artifacts", "publishedAt", "version"];
  const artifactFields = ["architecture", "inspection", "installable", "sha256", "size", "url"];

  test("keeps existing signed catalog targets", () => {
    const targets = Object.fromEntries(
      trustedCatalogContracts.map(({ version, target }) => [version, target]),
    );

    assert.equal(targets[1], "catalog.json");
    assert.equal(targets[2], "catalog-v2.json");
  });

  test("pins signed catalog v1", () => {
    const schema = trustedCatalogV1Schema;
    const app = schema.shape.apps.element;
    const release = app.shape.release.unwrap();
    const artifact = release.shape.artifacts.element;
    const inspection = artifact.shape.inspection.unwrap();

    assert.deepEqual(fields(schema), catalogFields);
    assert.equal(schema.shape.version.value, 1);
    assert.deepEqual(fields(app), appFields);
    assert.deepEqual(fields(app.shape.publisher), ["evidence", "identity"]);
    assert.deepEqual(fields(release), releaseFields);
    assert.deepEqual(fields(artifact), artifactFields);
    assert.deepEqual(fields(inspection), [
      "archive",
      "elfClass",
      "elfMachine",
      "format",
      "runtimeType",
    ]);
    assert.deepEqual(fields(inspection.shape.archive), archiveFields);
    assert.deepEqual(requiredFields(inspection.shape.archive), archiveRequiredFields);
    assert.deepEqual(fields(app.shape.sandbox), ["policy", "sha256"]);

    const sample = {
      version: 1,
      revision: "a".repeat(64),
      generatedAt: "2026-01-01T00:00:00.000Z",
      apps: [
        {
          id: "org.example.App",
          slug: "example",
          status: "current",
          publisher: {
            identity: "github:1",
            evidence: "https://github.com/example/app",
          },
          sandbox: {
            sha256: "b".repeat(64),
            policy: {
              network: "none",
              display: "none",
              audio: "none",
              processes: "isolated",
              ipc: false,
              filesystem: [],
              devices: [],
              sessionBus: { access: "none", rules: [] },
              systemBus: { access: "none", rules: [] },
            },
          },
          release: null,
        },
      ],
    };

    assert.deepEqual(schema.parse(sample), sample);
  });

  test("pins signed catalog v2", () => {
    const schema = trustedCatalogV2Schema;
    const app = schema.shape.apps.element;
    const release = app.shape.release.unwrap();
    const artifact = release.shape.artifacts.element;
    const inspection = artifact.shape.inspection.unwrap();

    assert.deepEqual(fields(schema), catalogFields);
    assert.equal(schema.shape.version.value, 2);
    assert.deepEqual(fields(app), appFields);
    assert.deepEqual(fields(app.shape.publisher), ["evidence", "identity"]);
    assert.deepEqual(fields(release), releaseFields);
    assert.deepEqual(fields(artifact), artifactFields);
    assert.deepEqual(fields(inspection), [
      "archive",
      "elfClass",
      "elfMachine",
      "format",
      "runtimeType",
    ]);
    assert.deepEqual(fields(inspection.shape.archive), archiveFields);
    assert.deepEqual(requiredFields(inspection.shape.archive), archiveRequiredFields);
    assert.deepEqual(fields(app.shape.sandbox), ["policy", "sha256", "version"]);

    const sample = {
      version: 2,
      revision: "a".repeat(64),
      generatedAt: "2026-01-01T00:00:00.000Z",
      apps: [
        {
          id: "org.example.App",
          slug: "example",
          status: "current",
          publisher: {
            identity: "github:1",
            evidence: "https://github.com/example/app",
          },
          sandbox: {
            version: 3,
            sha256: "b".repeat(64),
            policy: { futureField: true },
          },
          release: null,
        },
      ],
    };

    assert.deepEqual(schema.parse(sample), sample);
  });
});

describe("published sandbox contracts", () => {
  const filesystemLocations = [
    "desktop",
    "documents",
    "downloads",
    "home",
    "music",
    "pictures",
    "public-share",
    "removable-media",
    "templates",
    "videos",
  ];

  test("pins sandbox v1", () => {
    assert.deepEqual(fields(sandboxV1Schema), [
      "audio",
      "devices",
      "display",
      "filesystem",
      "ipc",
      "network",
      "processes",
      "sessionBus",
      "systemBus",
    ]);
    assert.deepEqual(requiredFields(sandboxV1Schema), fields(sandboxV1Schema));
    assert.deepEqual(fields(sandboxV1PolicySchema), [
      "audio",
      "devices",
      "display",
      "filesystem",
      "ipc",
      "network",
      "processes",
      "sessionBus",
      "systemBus",
      "version",
    ]);
    assert.equal(sandboxV1PolicySchema.shape.version.value, 1);
    assert.deepEqual([...sandboxV1FilesystemLocations].sort(), filesystemLocations);
    assert.deepEqual(options(sandboxV1Schema.shape.network), ["full", "none"]);
    assert.deepEqual(options(sandboxV1Schema.shape.audio), ["full", "none"]);
    assert.deepEqual(options(sandboxV1Schema.shape.processes), ["full", "isolated"]);
    assert.deepEqual(options(sandboxV1Schema.shape.display), [
      "none",
      "wayland",
      "wayland-or-x11",
      "x11",
    ]);
  });

  test("pins sandbox v2", () => {
    const filesystem = sandboxV2Schema.shape.filesystem.element;
    const devices = jsonShape(sandboxV2Schema.shape.devices.element);
    const broadDevices = devices.anyOf?.find((schema) => schema.enum);
    const scopedDevices = devices.anyOf?.find((schema) => schema.properties);
    const busRule = sandboxV2Schema.shape.sessionBus.options[1].shape.rules.element;

    assert.deepEqual(fields(sandboxV2Schema), [
      "audio",
      "desktopServices",
      "devices",
      "display",
      "filesystem",
      "ipc",
      "keyring",
      "network",
      "ownership",
      "polkit",
      "processes",
      "screenSharing",
      "screenshots",
      "securityKeys",
      "sessionBus",
      "systemBus",
    ]);
    assert.deepEqual(requiredFields(sandboxV2Schema), fields(sandboxV2Schema));
    assert.deepEqual(fields(sandboxV2PolicySchema), [
      "audio",
      "desktopServices",
      "devices",
      "display",
      "filesystem",
      "ipc",
      "keyring",
      "network",
      "ownership",
      "polkit",
      "processes",
      "screenSharing",
      "screenshots",
      "securityKeys",
      "sessionBus",
      "systemBus",
      "version",
    ]);
    assert.equal(sandboxV2PolicySchema.shape.version.value, 2);
    assert.deepEqual([...sandboxV2FilesystemLocations].sort(), filesystemLocations);
    assert.deepEqual(fields(filesystem), ["access", "location"]);
    assert.deepEqual(options(filesystem.shape.access), ["deny", "read-only", "read-write"]);
    assert.deepEqual(options(sandboxV2Schema.shape.network), ["full", "none"]);
    assert.deepEqual(options(sandboxV2Schema.shape.audio), ["full", "none"]);
    assert.deepEqual(options(sandboxV2Schema.shape.processes), ["full", "isolated"]);
    assert.deepEqual(options(sandboxV2Schema.shape.display), [
      "none",
      "wayland",
      "wayland-or-x11",
      "x11",
    ]);

    const desktopServices = sandboxV2Schema.shape.desktopServices;
    assert.deepEqual(fields(desktopServices), [
      "accessibility",
      "bluetooth",
      "location",
      "media-controls",
      "network-information",
      "notifications",
      "online-accounts",
      "system-tray",
    ]);
    assert.deepEqual(requiredFields(desktopServices), fields(desktopServices));

    const ownership = sandboxV2Schema.shape.ownership;
    assert.deepEqual(fields(ownership), ["application", "mediaPlayers"]);
    assert.deepEqual(requiredFields(ownership), ["application", "mediaPlayers"]);

    assert.ok(broadDevices?.enum);
    assert.deepEqual([...broadDevices.enum].sort(), [
      "camera",
      "drm",
      "fuse",
      "gpu",
      "hidraw",
      "input",
      "kvm",
      "optical",
      "serial",
      "uinput",
      "usb",
    ]);
    assert.ok(scopedDevices?.properties);
    assert.deepEqual(Object.keys(scopedDevices.properties).sort(), [
      "category",
      "productId",
      "vendorId",
    ]);
    assert.deepEqual([...(scopedDevices.required ?? [])].sort(), ["category", "vendorId"]);
    assert.ok(scopedDevices.properties.category?.enum);
    assert.deepEqual([...scopedDevices.properties.category.enum].sort(), [
      "camera",
      "hidraw",
      "input",
      "optical",
      "serial",
      "usb",
    ]);

    assert.deepEqual(
      sandboxV2Schema.shape.sessionBus.options.map((option) => option.shape.access.value).sort(),
      ["filtered", "full", "none"],
    );
    assert.deepEqual(fields(busRule), ["access", "name"]);
    assert.deepEqual(options(busRule.shape.access), ["own", "see", "talk"]);
    assert.equal(busRule.shape.name.safeParse("org.example.Service").success, true);
    assert.equal(busRule.shape.name.safeParse("org.example.Service.*").success, true);
    assert.equal(busRule.shape.name.safeParse("org.example.*").success, false);
  });
});
