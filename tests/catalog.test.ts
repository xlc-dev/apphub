import assert from "node:assert/strict";
import { describe, test } from "node:test";

import sharp from "sharp";

import { isAppIndexable } from "#lib/catalog/model";
import {
  globRegex,
  hashDownload,
  matchesArchitecture,
  needsArtifactInspection,
  selectAssets,
  sha256,
} from "#pipeline/artifacts";
import {
  maximumIconSize,
  maximumScreenshotHeight,
  maximumScreenshotWidth,
  normalizeImage,
  validateImage,
} from "#pipeline/media";
import {
  type App,
  appManifestSchema,
  appSchema,
  generatedMediaSchema,
  releaseLockSchema,
} from "#pipeline/schema";
import { canReuseObservation } from "#pipeline/update-releases";

const origin = {
  type: "upstream" as const,
  evidence: {
    method: "upstream-repository" as const,
    url: "https://github.com/example/app/releases",
  },
};

const observedAt = "2026-08-20T00:00:00Z";
const screenshotFile = `${"a".repeat(64)}.webp`;
const provenance = {
  metadata: {
    provider: "url" as const,
    sourceUrl: "https://example.org/app.metainfo.xml",
    providerId: "org.example.App",
  },
  releaseSource: {
    provider: "github" as const,
    configuredUrl: "https://github.com/example/app",
    sourceUrl: "https://github.com/example/app",
    projectId: "1",
    ownerId: "2",
  },
  refresh: {
    metadata: { lastAttemptAt: observedAt, lastSuccessAt: observedAt },
    releases: { lastAttemptAt: observedAt, lastSuccessAt: observedAt },
  },
};

const app: App = {
  id: "org.example.App",
  name: "Example",
  summary: "An example app",
  description: [
    {
      type: "paragraph",
      content: [{ type: "text", value: "An example application for tests." }],
    },
  ],
  projectLicense: "MIT",
  developer: { name: "Example Developers", url: "https://example.org/developers" },
  homepage: "https://example.org/",
  addedAt: "2026-08-20",
  categories: ["Utility"],
  origin,
  provenance,
  releaseSource: { type: "github", repository: "example/app" },
  icon: { source: "https://example.org/icon.png" },
  screenshots: [
    {
      file: screenshotFile,
      caption: "Main window",
      source: "https://example.org/screenshot.png",
    },
  ],
  sandbox: {
    version: 1,
    network: "none",
    display: "wayland",
    audio: "none",
    processes: "isolated",
    ipc: false,
    filesystem: [],
    devices: [],
    sessionBus: { access: "none", rules: [] },
    systemBus: { access: "none", rules: [] },
  },
};

function image(width = 128, height = width) {
  return sharp({
    create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
  });
}

async function errorMessage(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }

  throw new Error("Expected promise to reject");
}

describe("catalog schema", () => {
  test("accepts a complete application manifest", () => {
    assert.deepEqual(appSchema.parse(app), app);
  });

  test("requires an explicit AppImage origin", () => {
    const thirdParty = { type: "third-party" as const };

    assert.deepEqual(appSchema.parse({ ...app, origin: thirdParty }).origin, thirdParty);
    assert.throws(() => appSchema.parse({ ...app, origin: undefined }));
    assert.throws(() =>
      appSchema.parse({
        ...app,
        origin: { type: "upstream" },
      }),
    );
  });

  test("requires upstream repository evidence inside the configured release source", () => {
    const manifestSandbox = { ...app.sandbox };
    delete (manifestSandbox as { version?: number }).version;
    const manifest = {
      appstream: { type: "flathub", id: "org.example.App" },
      addedAt: "2026-08-20",
      origin: {
        type: "upstream",
        evidence: {
          method: "upstream-repository",
          url: "https://github.com/example/app/releases",
        },
      },
      releaseSource: { type: "github", repository: "example/app" },
      sandbox: manifestSandbox,
    };

    assert.equal(appManifestSchema.safeParse(manifest).success, true);
    assert.equal(
      appManifestSchema.safeParse({
        ...manifest,
        origin: {
          type: "upstream",
          evidence: {
            method: "upstream-repository",
            url: "https://github.com/other/app/releases",
          },
        },
      }).success,
      false,
    );
    assert.equal(
      appManifestSchema.safeParse({
        ...manifest,
        releaseSource: { type: "feed", url: "https://example.org/releases.json" },
      }).success,
      false,
    );
    assert.throws(
      () =>
        appSchema.parse({
          ...app,
          origin: {
            type: "upstream",
            evidence: {
              method: "upstream-repository",
              url: "https://github.com/other/app/releases",
            },
          },
        }),
      /Upstream repository evidence/,
    );
  });

  test("requires upstream link evidence inside a project URL", () => {
    assert.doesNotThrow(() =>
      appSchema.parse({
        ...app,
        origin: {
          type: "upstream",
          evidence: {
            method: "upstream-link",
            url: "https://example.org/about",
          },
        },
      }),
    );
    assert.throws(
      () =>
        appSchema.parse({
          ...app,
          origin: {
            type: "upstream",
            evidence: {
              method: "upstream-link",
              url: "https://elsewhere.org/releases",
            },
          },
        }),
      /Upstream link evidence/,
    );
  });

  test("rejects unknown manifest fields", () => {
    assert.throws(() => appSchema.parse({ ...app, unknown: true }));
  });

  test("requires content-addressed WebP media", () => {
    assert.throws(() =>
      generatedMediaSchema.parse({
        icon: { file: "icon.png", source: "https://example.org/icon.png" },
        screenshots: app.screenshots,
      }),
    );
  });

  test("requires HTTPS URLs", () => {
    assert.throws(
      () => appSchema.parse({ ...app, homepage: "http://example.org" }),
      /Must use HTTPS/,
    );
  });

  test("requires core AppStream metadata", () => {
    for (const field of [
      "description",
      "projectLicense",
      "developer",
      "homepage",
      "addedAt",
      "categories",
    ] as const) {
      assert.throws(() => appSchema.parse({ ...app, [field]: undefined }));
    }
  });

  test("uses registered category identifiers", () => {
    assert.deepEqual(
      appSchema.parse({ ...app, categories: ["Graphics", "2DGraphics"] }).categories,
      ["Graphics", "2DGraphics"],
    );
    assert.throws(() => appSchema.parse({ ...app, categories: ["Audio & Video"] }));
    assert.throws(() => appSchema.parse({ ...app, categories: ["MadeUpCategory"] }));
    assert.throws(
      () => appSchema.parse({ ...app, categories: ["Utility", "Utility"] }),
      /Categories must be unique/,
    );
  });

  test("requires a main category", () => {
    assert.throws(
      () => appSchema.parse({ ...app, categories: ["TextEditor"] }),
      /At least one main category is required/,
    );
    assert.deepEqual(
      appSchema.parse({ ...app, categories: ["Utility", "TextEditor"] }).categories,
      ["Utility", "TextEditor"],
    );
  });

  test("requires an SPDX project license expression", () => {
    assert.equal(
      appSchema.parse({ ...app, projectLicense: "MIT OR Apache-2.0" }).projectLicense,
      "MIT OR Apache-2.0",
    );
    assert.throws(
      () => appSchema.parse({ ...app, projectLicense: "MadeUpLicense" }),
      /Must be a valid SPDX license expression/,
    );
  });

  test("drops the AppStream EULA link from proprietary license references", () => {
    assert.equal(
      appSchema.parse({
        ...app,
        projectLicense: "LicenseRef-proprietary=https://example.com/eula",
      }).projectLicense,
      "LicenseRef-proprietary",
    );
    assert.equal(
      appSchema.parse({
        ...app,
        projectLicense: `LicenseRef-proprietary=https://example.com/${"a".repeat(120)}`,
      }).projectLicense,
      "LicenseRef-proprietary",
    );
  });

  test("accepts MIME types and URI handlers", () => {
    assert.deepEqual(
      appSchema.parse({
        ...app,
        mimeTypes: ["video/mp4", "x-scheme-handler/magnet"],
      }).mimeTypes,
      ["video/mp4", "x-scheme-handler/magnet"],
    );
    assert.throws(() => appSchema.parse({ ...app, mimeTypes: ["not-a-mime-type"] }));
  });

  test("rejects duplicate keywords", () => {
    assert.throws(
      () => appSchema.parse({ ...app, keywords: ["example", "Example"] }),
      /Keywords must be unique/,
    );
  });

  test("limits contributor-controlled text", () => {
    assert.throws(() => appSchema.parse({ ...app, summary: "x".repeat(201) }));
    assert.throws(() =>
      appSchema.parse({
        ...app,
        screenshots: [{ ...app.screenshots[0], caption: "x".repeat(201) }],
      }),
    );
  });

  test("requires at least one screenshot", () => {
    assert.throws(() => appSchema.parse({ ...app, screenshots: [] }));
  });

  test("requires screenshot descriptions", () => {
    assert.throws(() =>
      appSchema.parse({ ...app, screenshots: [{ ...app.screenshots[0], caption: undefined }] }),
    );
  });

  test("rejects screenshot paths", () => {
    assert.throws(() =>
      appSchema.parse({
        ...app,
        screenshots: [{ ...app.screenshots[0], file: "../screenshot.png" }],
      }),
    );
  });

  test("rejects duplicate screenshots", () => {
    assert.throws(
      () =>
        appSchema.parse({
          ...app,
          screenshots: [app.screenshots[0], app.screenshots[0]],
        }),
      /Screenshot files must be unique/,
    );
  });

  test("keeps at most five screenshots", () => {
    assert.throws(() =>
      appSchema.parse({
        ...app,
        screenshots: Array.from({ length: 6 }, (_, index) => ({
          ...app.screenshots[0],
          file: `${index.toString(16).padStart(64, "0")}.webp`,
        })),
      }),
    );
  });

  test("accepts GitLab and Codeberg release sources", () => {
    assert.deepEqual(
      appSchema.parse({
        ...app,
        origin: { type: "third-party" },
        releaseSource: { type: "gitlab", repository: "example/tools/app" },
      }).releaseSource,
      { type: "gitlab", repository: "example/tools/app" },
    );
    assert.deepEqual(
      appSchema.parse({
        ...app,
        origin: { type: "third-party" },
        releaseSource: { type: "codeberg", repository: "example/app" },
      }).releaseSource,
      { type: "codeberg", repository: "example/app" },
    );
  });

  test("accepts a tag filter on forge release sources", () => {
    assert.deepEqual(
      appSchema.parse({
        ...app,
        origin: { type: "third-party" },
        releaseSource: {
          type: "github",
          repository: "example/app",
          tags: "desktop-v*",
        },
      }).releaseSource,
      { type: "github", repository: "example/app", tags: "desktop-v*" },
    );
    assert.throws(() =>
      appSchema.parse({
        ...app,
        origin: { type: "third-party" },
        releaseSource: { type: "github", repository: "example/app", tags: "" },
      }),
    );
    assert.throws(() =>
      appSchema.parse({
        ...app,
        origin: { type: "third-party" },
        releaseSource: {
          type: "feed",
          url: "https://example.org/releases.json",
          tags: "desktop-v*",
        },
      }),
    );
  });

  test("accepts structured release feeds", () => {
    assert.deepEqual(
      appSchema.parse({
        ...app,
        origin: { type: "third-party" },
        releaseSource: { type: "feed", url: "https://example.org/releases.json" },
      }).releaseSource,
      { type: "feed", url: "https://example.org/releases.json" },
    );
  });

  test("requires a complete sandbox policy", () => {
    assert.throws(() => appSchema.parse({ ...app, sandbox: undefined }));
    assert.throws(() =>
      appSchema.parse({ ...app, sandbox: { ...app.sandbox, network: undefined } }),
    );
  });

  test("rejects duplicate sandbox permissions", () => {
    assert.throws(
      () =>
        appSchema.parse({
          ...app,
          sandbox: {
            ...app.sandbox,
            filesystem: [
              { location: "documents", access: "read-only" },
              { location: "documents", access: "read-write" },
            ],
          },
        }),
      /Filesystem locations must be unique/,
    );
  });

  test("requires exact D-Bus names", () => {
    assert.throws(() =>
      appSchema.parse({
        ...app,
        sandbox: {
          ...app.sandbox,
          sessionBus: {
            access: "filtered",
            rules: [{ name: "org.example.*", access: "talk" }],
          },
        },
      }),
    );
  });

  test("requires rules only for filtered D-Bus access", () => {
    assert.throws(() =>
      appSchema.parse({
        ...app,
        sandbox: {
          ...app.sandbox,
          sessionBus: { access: "filtered", rules: [] },
        },
      }),
    );
    assert.throws(() =>
      appSchema.parse({
        ...app,
        sandbox: {
          ...app.sandbox,
          sessionBus: {
            access: "full",
            rules: [{ name: "org.example.Service", access: "talk" }],
          },
        },
      }),
    );
  });

  test("rejects unsafe asset patterns", () => {
    assert.throws(
      () => appSchema.parse({ ...app, assets: { x86_64: "downloads/Example.AppImage" } }),
      /filename pattern/,
    );
  });
});

describe("release lock schema", () => {
  const release = {
    version: "2.0",
    publishedAt: "2026-08-02T00:00:00Z",
    page: "https://example.org/releases/2.0",
    artifacts: [
      {
        architecture: "x86_64" as const,
        name: "Example-x86_64.AppImage",
        url: "https://example.org/Example-x86_64.AppImage",
        size: 1,
        sha256: "0".repeat(64),
        capabilities: { fuse: false, zsync: false, anylinux: false },
      },
    ],
  };

  test("retains only the current release", () => {
    const older = {
      ...release,
      version: "1.0",
      publishedAt: "2026-08-01T00:00:00Z",
      page: "https://example.org/releases/1.0",
    };

    assert.throws(() => releaseLockSchema.parse({ appId: app.id, releases: [older, release] }));
  });

  test("rejects duplicate architectures in a release", () => {
    const duplicate = {
      ...release,
      artifacts: [release.artifacts[0], { ...release.artifacts[0], name: "Other.AppImage" }],
    };

    assert.throws(
      () => releaseLockSchema.parse({ appId: app.id, releases: [duplicate] }),
      /Release architectures must be unique/,
    );
  });
});

describe("asset matching", () => {
  test("glob patterns are anchored", () => {
    const pattern = globRegex("Example-*-x86_64.AppImage");

    assert.equal(pattern.test("Example-1-x86_64.AppImage"), true);
    assert.equal(pattern.test("prefix-Example-1-x86_64.AppImage"), false);
  });

  test("architectures require filename boundaries", () => {
    assert.equal(matchesArchitecture("Example-x86_64.AppImage", "x86_64"), true);
    assert.equal(matchesArchitecture("Example-amd64.AppImage", "x86_64"), true);
    assert.equal(matchesArchitecture("Example-x64.AppImage", "x86_64"), true);
    assert.equal(matchesArchitecture("Example-linux64.AppImage", "x86_64"), false);
    assert.equal(matchesArchitecture("Example-notarm64.AppImage", "aarch64"), false);
    assert.equal(matchesArchitecture("Example-arm64.AppImage.zsync", "aarch64"), false);
  });

  test("supports single-architecture releases", () => {
    assert.deepEqual(selectAssets(app, [{ name: "Example-x86_64.AppImage" }]), [
      { architecture: "x86_64", asset: { name: "Example-x86_64.AppImage" } },
    ]);
  });

  test("supports additional and custom architectures", () => {
    assert.deepEqual(
      selectAssets(
        {
          ...app,
          assets: { riscv64: "Example-riscv64.AppImage", loongarch64: "*-la64.AppImage" },
        },
        [{ name: "Example-riscv64.AppImage" }, { name: "Example-la64.AppImage" }],
      ).map(({ architecture }) => architecture),
      ["loongarch64", "riscv64"],
    );
  });

  test("ambiguous assets fail closed", () => {
    assert.throws(
      () =>
        selectAssets(app, [
          { name: "Example-1-x86_64.AppImage" },
          { name: "Example-2-x86_64.AppImage" },
        ]),
      /expected one x86_64 asset, found 2/,
    );
  });

  test("treats an untagged AppImage as x86_64", () => {
    assert.deepEqual(
      selectAssets(app, [
        { name: "Example-1.15.1-arm64.AppImage" },
        { name: "Example-1.15.1.AppImage" },
        { name: "example_1.15.1_amd64.deb" },
        { name: "Example-1.15.1.dmg" },
      ]),
      [
        { architecture: "x86_64", asset: { name: "Example-1.15.1.AppImage" } },
        { architecture: "aarch64", asset: { name: "Example-1.15.1-arm64.AppImage" } },
      ],
    );
  });

  test("prefers an explicit x86_64 asset over an untagged one", () => {
    assert.deepEqual(
      selectAssets(app, [{ name: "Example.AppImage" }, { name: "Example-x86_64.AppImage" }]),
      [{ architecture: "x86_64", asset: { name: "Example-x86_64.AppImage" } }],
    );
  });

  test("ambiguous untagged assets fail closed", () => {
    assert.throws(
      () => selectAssets(app, [{ name: "Example.AppImage" }, { name: "Example-debug.AppImage" }]),
      /expected one x86_64 asset, found 2/,
    );
  });

  test("does not treat other architecture names as x86_64", () => {
    assert.deepEqual(
      selectAssets(app, [{ name: "Example-ia32.AppImage" }, { name: "Example-arm64.AppImage" }]),
      [{ architecture: "aarch64", asset: { name: "Example-arm64.AppImage" } }],
    );
  });

  test("does not select one asset for multiple architectures", () => {
    assert.throws(
      () =>
        selectAssets(
          { ...app, assets: { x86_64: "Example.AppImage", aarch64: "Example.AppImage" } },
          [{ name: "Example.AppImage" }],
        ),
      /selected the same asset/,
    );
  });
});

describe("download hashing", () => {
  const url = "https://example.org/fixture.AppImage";
  const fetcher = () => Promise.resolve(new Response("apphub"));

  test("hashes an exact-size download", async () => {
    assert.deepEqual(await hashDownload({ name: "fixture", url, size: 6 }, { fetcher }), {
      size: 6,
      sha256: sha256(Buffer.from("apphub")),
      capabilities: { fuse: false, zsync: false, anylinux: false },
    });
  });

  test("measures a download without a published size", async () => {
    assert.deepEqual(await hashDownload({ name: "fixture", url }, { fetcher }), {
      size: 6,
      sha256: sha256(Buffer.from("apphub")),
      capabilities: { fuse: false, zsync: false, anylinux: false },
    });
  });

  test("inspects AppImage capabilities across stream chunks", async () => {
    const bytes = Buffer.concat([
      Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0, 0x41, 0x49, 2]),
      Buffer.from("libfuse.so.2 zsync|https://example.org/update.zsync"),
    ]);

    assert.deepEqual(
      (
        await hashDownload(
          { name: "Example-anylinux-x86_64.AppImage", url },
          { fetcher: () => Promise.resolve(new Response(bytes)) },
        )
      ).capabilities,
      { runtimeType: 2, fuse: true, zsync: true, anylinux: true },
    );
  });

  test("rejects downloads with a different published size", async () => {
    assert.match(
      await errorMessage(hashDownload({ name: "fixture", url, size: 7 }, { fetcher })),
      /differs from published size/,
    );
  });

  test("stops downloads that exceed their published size", async () => {
    assert.match(
      await errorMessage(hashDownload({ name: "fixture", url, size: 5 }, { fetcher })),
      /exceeds published size/,
    );
  });

  test("rejects an oversized response before streaming it", async () => {
    const body = new ReadableStream({
      pull(controller) {
        controller.enqueue(Buffer.from("123456"));
        controller.close();
      },
    });
    const oversized = () =>
      Promise.resolve(new Response(body, { headers: { "content-length": "6" } }));

    assert.match(
      await errorMessage(
        hashDownload({ name: "fixture", url }, { fetcher: oversized, maximumSize: 5 }),
      ),
      /response exceeds size limit/,
    );
  });
});

describe("release observations", () => {
  const recorded = {
    architecture: "x86_64" as const,
    name: "Example-x86_64.AppImage",
    url: "https://example.org/Example-x86_64.AppImage",
    assetId: "123",
    size: 100,
    sha256: "a".repeat(64),
    capabilities: { runtimeType: 2 as const, fuse: true, zsync: false, anylinux: false },
    inspection: {
      format: "appimage" as const,
      runtimeType: 2 as const,
      elfClass: 64 as const,
      elfMachine: 62,
      archive: {
        format: "squashfs" as const,
        offset: 128,
        bytesUsed: 90,
        inodes: 10,
        blockSize: 131072,
      },
    },
  };

  test("requires backfilling artifacts without inspection evidence", () => {
    const inspected = {
      appId: "org.example.App",
      releases: [
        {
          version: "1",
          publishedAt: "2026-01-01T00:00:00Z",
          page: recorded.url,
          artifacts: [recorded],
        },
      ],
    };
    const { inspection: _inspection, ...uninspected } = recorded;

    assert.equal(needsArtifactInspection(inspected), false);
    assert.equal(
      needsArtifactInspection({
        ...inspected,
        releases: [{ ...inspected.releases[0]!, artifacts: [uninspected] }],
      }),
      true,
    );
  });

  test("reuses an unchanged provider asset without downloading it again", () => {
    assert.equal(canReuseObservation(recorded, { ...recorded, size: 100 }), true);
    assert.equal(canReuseObservation(recorded, { ...recorded, assetId: "456", size: 100 }), false);
    assert.equal(canReuseObservation(recorded, { ...recorded, size: 101 }), false);
    const { inspection: _inspection, ...uninspected } = recorded;
    assert.equal(canReuseObservation(uninspected, { ...recorded, size: 100 }), false);
  });

  test("reuses an artifact identified by its published checksum", () => {
    const { assetId: _assetId, sha256, capabilities: _capabilities, ...artifact } = recorded;

    assert.equal(
      canReuseObservation(recorded, {
        ...artifact,
        publishedSha256: { value: sha256, sourceUrl: "https://example.org/releases" },
      }),
      true,
    );
  });
});

describe("image validation", () => {
  test("normalizes icons and screenshots to bounded WebP", async () => {
    const icon = await normalizeImage(await image(512).png().toBuffer(), true);
    const screenshot = await normalizeImage(await image(2400, 1600).png().toBuffer());
    const iconMetadata = await sharp(icon).metadata();
    const screenshotMetadata = await sharp(screenshot).metadata();

    assert.equal(iconMetadata.format, "webp");
    assert.equal(iconMetadata.width, maximumIconSize);
    assert.equal(iconMetadata.height, maximumIconSize);
    assert.equal(screenshotMetadata.format, "webp");
    assert.ok(screenshotMetadata.width <= maximumScreenshotWidth);
    assert.ok(screenshotMetadata.height <= maximumScreenshotHeight);
  });

  test("accepts supported web image formats", async () => {
    const images = [
      ["icon.png", await image().png().toBuffer()],
      ["icon.jpg", await image().jpeg().toBuffer()],
      ["icon.webp", await image().webp().toBuffer()],
      ["icon.avif", await image().avif().toBuffer()],
    ] as const;

    for (const [file, data] of images) {
      await validateImage(data, file, app.id, { icon: true });
    }
  });

  test("rejects non-square icons", async () => {
    const data = await image(128, 256).png().toBuffer();

    assert.match(
      await errorMessage(validateImage(data, "icon.png", app.id, { icon: true })),
      /icon must be square/,
    );
  });

  test("rejects corrupt and truncated images", async () => {
    const valid = await image().png().toBuffer();

    assert.match(
      await errorMessage(validateImage(Buffer.from("not an image"), "icon.png", app.id)),
      new RegExp(app.id),
    );
    assert.match(
      await errorMessage(validateImage(valid.subarray(0, 24), "icon.png", app.id)),
      new RegExp(app.id),
    );
  });

  test("rejects icons outside the supported dimensions", async () => {
    assert.match(
      await errorMessage(
        validateImage(await image(64).png().toBuffer(), "icon.png", app.id, { icon: true }),
      ),
      /between 128 and 1024 pixels/,
    );
    assert.match(
      await errorMessage(
        validateImage(await image(2048).png().toBuffer(), "icon.png", app.id, { icon: true }),
      ),
      /between 128 and 1024 pixels/,
    );
  });

  test("rejects excessive screenshot dimensions", async () => {
    const data = await image(8193, 1).png().toBuffer();

    assert.match(
      await errorMessage(validateImage(data, "screenshot-1.png", app.id)),
      /must not exceed 8192 pixels/,
    );
  });

  test("rejects images that do not match their extension", async () => {
    const data = await image().png().toBuffer();

    assert.match(
      await errorMessage(validateImage(data, "screenshot-1.jpg", app.id)),
      /does not match its image format/,
    );
  });

  test("rejects unsupported formats", async () => {
    const data = await image().gif().toBuffer();

    assert.match(
      await errorMessage(validateImage(data, "screenshot-1.gif", app.id)),
      /unsupported image format/,
    );
  });
});

test("application indexing follows lifecycle state", () => {
  assert.equal(isAppIndexable({ status: "current" }), true);
  assert.equal(isAppIndexable({ status: "stale" }), true);
  assert.equal(isAppIndexable({ status: "unavailable" }), true);
  assert.equal(isAppIndexable({ status: "quarantined" }), false);
});
