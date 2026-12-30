import assert from "node:assert/strict";
import { test } from "node:test";

import {
  RepositoryRateLimitError,
  fetchRepositoryStars,
  repositoryStarEtagsSchema,
  repositoryStarRequest,
  repositoryStarsSchema,
} from "#lib/catalog/repository-stars";

test("validates stored repository stars", () => {
  const state = {
    lastAttemptAt: "2026-08-26T12:00:00Z",
    lastSuccessAt: "2026-08-26T12:00:00Z",
  };

  assert.deepEqual(repositoryStarsSchema.parse({ values: { app: 42 }, refresh: { app: state } }), {
    values: { app: 42 },
    refresh: { app: state },
  });
  assert.throws(() => repositoryStarsSchema.parse({ values: { app: -1 }, refresh: {} }));
  assert.deepEqual(repositoryStarEtagsSchema.parse({ app: '"stars"' }), {
    app: '"stars"',
  });
  assert.throws(() => repositoryStarEtagsSchema.parse({ app: "" }));
});

async function rejectionMessage(promise: Promise<unknown>) {
  try {
    await promise;

    return "";
  } catch (error) {
    return String(error);
  }
}

test("builds requests for supported repository hosts", () => {
  assert.deepEqual(repositoryStarRequest("https://github.com/example/app.git", "token"), {
    url: "https://api.github.com/repos/example/app",
    field: "stargazers_count",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer token",
      "User-Agent": "AppHub catalog updater",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  assert.deepEqual(repositoryStarRequest("https://gitlab.com/example/tools/app"), {
    url: "https://gitlab.com/api/v4/projects/example%2Ftools%2Fapp",
    field: "star_count",
  });
  assert.deepEqual(repositoryStarRequest("https://codeberg.org/example/app"), {
    url: "https://codeberg.org/api/v1/repos/example/app",
    field: "stars_count",
  });
  assert.equal(repositoryStarRequest("https://example.org/example/app"), null);
});

test("reads a valid star count", async () => {
  const fetcher = () =>
    Promise.resolve(
      new Response(JSON.stringify({ star_count: 42 }), {
        headers: { "content-type": "application/json" },
      }),
    );

  assert.deepEqual(
    await fetchRepositoryStars("https://gitlab.com/example/app", undefined, undefined, fetcher),
    { count: 42 },
  );
});

test("reuses repository stars after a conditional response", async () => {
  const fetcher = (_url: string, init?: RequestInit) => {
    assert.deepEqual(Object.fromEntries(new Headers(init?.headers)), {
      accept: "application/vnd.github+json",
      authorization: "Bearer token",
      "if-none-match": '"stars"',
      "user-agent": "AppHub catalog updater",
      "x-github-api-version": "2022-11-28",
    });

    return Promise.resolve(new Response(null, { status: 304 }));
  };

  assert.deepEqual(
    await fetchRepositoryStars("https://github.com/example/app", "token", '"stars"', fetcher),
    { etag: '"stars"' },
  );
});

test("rejects invalid and failed responses", async () => {
  const invalid = () => Promise.resolve(new Response(JSON.stringify({ stars_count: -1 })));
  const failed = () => Promise.resolve(new Response(null, { status: 503 }));
  const oversized = () =>
    Promise.resolve(new Response(null, { headers: { "content-length": String(1024 * 1024 + 1) } }));

  assert.notEqual(
    await rejectionMessage(
      fetchRepositoryStars("https://codeberg.org/example/app", undefined, undefined, invalid),
    ),
    "",
  );
  assert.match(
    await rejectionMessage(
      fetchRepositoryStars("https://github.com/example/app", undefined, undefined, failed),
    ),
    /503/,
  );
  assert.match(
    await rejectionMessage(
      fetchRepositoryStars("https://codeberg.org/example/app", undefined, undefined, oversized),
    ),
    /too large/,
  );
});

test("identifies rate-limit responses", async () => {
  const fetcher = () =>
    Promise.resolve(
      new Response(null, {
        status: 429,
        headers: { "retry-after": "60" },
      }),
    );

  await assert.rejects(
    fetchRepositoryStars("https://github.com/example/app", undefined, undefined, fetcher),
    RepositoryRateLimitError,
  );
});
