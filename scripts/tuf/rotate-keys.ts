import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { writeJsonAtomic } from "#pipeline/files";
import { type TufRoleName, rotateTufKeys, tufRoles } from "#pipeline/tuf/rotation";
import { resolvePrivateKeyDirectory } from "#scripts/tuf/key-directory";

const [oldDirectoryArgument, newDirectoryArgument, ...roleArguments] = process.argv.slice(2);

if (!oldDirectoryArgument || !newDirectoryArgument || roleArguments.length === 0) {
  throw new Error(
    "usage: pnpm run rotate-tuf-keys -- <current-key-directory> <next-key-directory> <role>...",
  );
}

const oldDirectory = resolvePrivateKeyDirectory(oldDirectoryArgument);
const newDirectory = resolvePrivateKeyDirectory(newDirectoryArgument);

if (oldDirectory === newDirectory) {
  throw new Error("current and next key directories must be different");
}

const roles: TufRoleName[] = [];

for (const role of roleArguments) {
  if (!tufRoles.includes(role as TufRoleName)) {
    throw new Error(`Unknown TUF role: ${role}`);
  }
  if (roles.includes(role as TufRoleName)) {
    throw new Error(`Duplicate TUF role: ${role}`);
  }

  roles.push(role as TufRoleName);
}

async function readKey(directory: string, role: TufRoleName) {
  const path = resolve(directory, `${role}.private.pem`);

  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`Missing ${role} key: ${path}`);
    }

    throw error;
  }
}

const rootPath = new URL("../../trust/root.json", import.meta.url);
const revocationsPath = new URL("../../trust/revocations.json", import.meta.url);
const oldRootKey = await readKey(oldDirectory, "root");
const newRoleKeys: Partial<Record<TufRoleName, string>> = {};

for (const role of roles) {
  newRoleKeys[role] = await readKey(newDirectory, role);
}

const result = rotateTufKeys({
  rootEnvelope: JSON.parse(await readFile(rootPath, "utf8")) as unknown,
  revocationsEnvelope: JSON.parse(await readFile(revocationsPath, "utf8")) as unknown,
  oldRootKey,
  newRoleKeys,
});

await writeJsonAtomic(rootPath, result.root);

if (result.revocations) {
  await writeJsonAtomic(revocationsPath, result.revocations);
}

console.log(
  `Rotated TUF roles: ${result.rotatedRoles.join(", ")}. Updated trust/root.json${result.revocations ? " and trust/revocations.json" : ""}. Replace the corresponding Actions secrets, regenerate the signed catalog, and validate before publishing.`,
);
