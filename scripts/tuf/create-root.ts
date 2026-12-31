import { generateKeyPairSync } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { writeJsonAtomic } from "#pipeline/files";
import {
  signTuf,
  tufKeyFromPrivate,
  tufRevocationsSchema,
  tufRootSchema,
} from "#pipeline/tuf/metadata";
import { resolvePrivateKeyDirectory } from "#scripts/tuf/key-directory";

const privateDirectoryArgument = process.argv[2];
if (!privateDirectoryArgument) {
  throw new Error("usage: pnpm run create-tuf-root -- <private-directory>");
}

const privateDirectory = resolvePrivateKeyDirectory(privateDirectoryArgument);
const trustDirectory = new URL("../../trust/", import.meta.url);
const rootPath = new URL("root.json", trustDirectory);
const revocationsPath = new URL("revocations.json", trustDirectory);

async function absent(path: URL) {
  try {
    await access(path);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return true;
    }

    throw error;
  }
}

if (!(await absent(rootPath)) || !(await absent(revocationsPath))) {
  throw new Error("TUF trust metadata already exists; use rotate-tuf-keys to change keys");
}

function createPrivateKey() {
  return generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
}

const names = ["root", "targets", "snapshot", "timestamp", "revocations"] as const;
const keys = Object.fromEntries(names.map((name) => [name, createPrivateKey()])) as Record<
  (typeof names)[number],
  string
>;
const publicKeys = Object.fromEntries(
  names.map((name) => {
    const key = tufKeyFromPrivate(keys[name]);
    return [key.keyid, key.value];
  }),
);
const role = (name: (typeof names)[number]) => {
  const key = tufKeyFromPrivate(keys[name]);
  return { keyids: [key.keyid], threshold: 1 };
};
const now = new Date();
const root = tufRootSchema.parse({
  _type: "root",
  spec_version: "1.0.31",
  version: 1,
  expires: new Date(now.getTime() + 5 * 365 * 24 * 60 * 60 * 1000).toISOString(),
  consistent_snapshot: true,
  keys: publicKeys,
  roles: Object.fromEntries(names.map((name) => [name, role(name)])),
});
const revocations = tufRevocationsSchema.parse({
  _type: "revocations",
  spec_version: "1.0.31",
  version: 1,
  expires: new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString(),
  revoked: [],
});

await mkdir(privateDirectory, { recursive: false, mode: 0o700 });
for (const name of names) {
  await writeFile(resolve(privateDirectory, `${name}.private.pem`), keys[name], {
    flag: "wx",
    mode: 0o600,
  });
}

await mkdir(trustDirectory, { recursive: true });
await writeJsonAtomic(rootPath, signTuf(root, keys.root));
await writeJsonAtomic(revocationsPath, signTuf(revocations, keys.revocations));
