import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("production always signs published catalog state", async () => {
  for (const file of ["pages.yml", "catalog-refresh.yml", "revoke.yml"]) {
    const workflow = await readFile(`.github/workflows/${file}`, "utf8");
    assert.doesNotMatch(workflow, /TUF_ENABLED/);
  }
});

test("production publishes media before building", async () => {
  const workflow = await readFile(".github/workflows/pages.yml", "utf8");
  const publish = workflow.indexOf("run: pnpm run publish-github-media");
  const build = workflow.indexOf("run: pnpm run build");

  assert.notEqual(publish, -1);
  assert.ok(build > publish);
});

test("successful deployments clean up unused media", async () => {
  const pages = await readFile(".github/workflows/pages.yml", "utf8");
  const deploy = pages.indexOf("- name: Deploy site");
  const cleanup = pages.indexOf("- name: Clean up unused media");

  assert.ok(deploy !== -1 && cleanup > deploy);
  assert.ok(
    pages.indexOf("run: pnpm run cleanup-github-media") >
      pages.indexOf("uses: actions/deploy-pages"),
  );

  for (const file of ["pages.yml", "catalog-refresh.yml"]) {
    const workflow = await readFile(`.github/workflows/${file}`, "utf8");
    const cleanupJob = workflow.indexOf("\n  cleanup:\n");

    assert.ok(cleanupJob > workflow.indexOf("\n  deploy:\n"));
    const cleanupSection = workflow.slice(cleanupJob);
    assert.match(cleanupSection, /needs: deploy\n/);
    assert.match(cleanupSection, /if: needs\.deploy\.result == 'success'\n/);
    assert.match(cleanupSection, /run: pnpm run cleanup-github-media/);
  }
});

test("media publication does not request repository administration access", async () => {
  for (const file of ["pages.yml", "catalog-refresh.yml"]) {
    const workflow = await readFile(`.github/workflows/${file}`, "utf8");
    assert.doesNotMatch(workflow, /permission-administration/);
  }
});

test("automation commits generated state but never application manifests", async () => {
  for (const file of ["pages.yml", "catalog-refresh.yml"]) {
    const workflow = await readFile(`.github/workflows/${file}`, "utf8");
    const stagedPaths = [...workflow.matchAll(/^\s*git add (.+)$/gm)].map((match) => match[1]!);

    assert.ok(stagedPaths.length > 0, `${file} must stage generated publication state`);
    assert.ok(stagedPaths.every((paths) => !/(^|\s)apps(?:\/|\s|$)/.test(paths)));
    assert.ok(stagedPaths.every((paths) => paths.includes(".generated")));
  }
});

test("AnyLinux import verification keeps dead application deletions", async () => {
  const workflow = await readFile(".github/workflows/import-anylinux.yml", "utf8");

  assert.match(workflow, /if ! test -e "\$path"; then\n\s+continue\n\s+fi/);
  assert.match(workflow, /## Removed dead applications/);
});

test("the AnyLinux importer proposes manifests without generated state", async () => {
  const workflow = await readFile(".github/workflows/import-anylinux.yml", "utf8");
  const stagedPaths = [...workflow.matchAll(/^\s*git add (.+)$/gm)].map((match) => match[1]!);

  assert.deepEqual(stagedPaths, ["apps"]);
  assert.doesNotMatch(workflow, /git add[^\n]*\.generated/);
  assert.match(workflow, /git push --force origin "\$branch"/);
  assert.doesNotMatch(workflow, /git push[^\n]*\bmain\b/);
  assert.match(workflow, /APPHUB_IMPORT_FAILURE_LOG/);
  assert.match(workflow, /scripts\/catalog\/generate\.ts "\$slug" > "\$log" 2>&1/);
  assert.match(workflow, /No import report was written/);

  const authConfigured = workflow.indexOf("gh auth setup-git");
  assert.ok(
    authConfigured >= 0 && authConfigured < workflow.indexOf("git push"),
    "the workflow configures git credentials before pushing",
  );
});

test("CI reports required checks for merge queue groups", async () => {
  const workflow = await readFile(".github/workflows/ci.yml", "utf8");

  assert.match(workflow, /^on:\n {2}pull_request:\n {2}merge_group:\n/m);
  assert.match(
    workflow,
    /BASE_SHA: \$\{\{ github\.event\.merge_group\.base_sha \|\| github\.event\.pull_request\.base\.sha \}\}/,
  );
  assert.match(workflow, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
});

test("refresh batch artifacts extract into directories expected by the finalizer", async () => {
  const workflow = await readFile(".github/workflows/catalog-refresh.yml", "utf8");
  const download = workflow.slice(workflow.indexOf("- name: Download batch results"));

  assert.match(workflow, /path: \/tmp\/\$\{\{ matrix\.id \}\}\n/);
  assert.match(download, /pattern: batch-\*\n\s+path: \/tmp\/refresh-results\n/);
  assert.doesNotMatch(download, /merge-multiple: true/);
});

test("changed applications use the public GitHub token", async () => {
  const workflow = await readFile(".github/workflows/pages.yml", "utf8");
  const refresh = workflow.indexOf("- name: Refresh changed applications");
  const validate = workflow.indexOf("- name: Validate generated catalog");

  assert.ok(refresh !== -1 && validate > refresh);
  assert.match(
    workflow.slice(refresh, validate),
    /GITHUB_TOKEN: \$\{\{ secrets\.PUBLIC_GITHUB_TOKEN \}\}\n\s+run: sh scripts\/catalog\/generate-changed-apps\.sh/,
  );
});

test("repository statistics use the public GitHub token", async () => {
  const workflow = await readFile(".github/workflows/catalog-refresh.yml", "utf8");
  const token = workflow.indexOf("id: app-token");
  const statistics = workflow.indexOf("- name: Refresh statistics");

  assert.ok(token > statistics);
  assert.match(
    workflow.slice(statistics),
    /GITHUB_TOKEN: \$\{\{ secrets\.PUBLIC_GITHUB_TOKEN \}\}\n\s+run: pnpm run update-downloads/,
  );
});

test("release refreshes authenticate with the public GitHub token", async () => {
  const workflow = await readFile(".github/workflows/catalog-refresh.yml", "utf8");
  const batch = workflow.indexOf("- name: Refresh batch");
  const upload = workflow.indexOf("- name: Upload batch result");

  assert.ok(batch !== -1 && upload > batch);
  assert.match(
    workflow.slice(batch, upload),
    /GITHUB_TOKEN: \$\{\{ secrets\.PUBLIC_GITHUB_TOKEN \}\}\n\s+run: pnpm run run-refresh-batch/,
  );
});
