import { readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const projectDirectory = pathToFileURL(`${process.cwd()}/`);
const generated = new URL(".generated/tuf/", projectDirectory);
const trust = new URL("trust/", projectDirectory);

async function optionalFiles(directory: URL) {
  try {
    return await readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

export async function listTufStaticFiles() {
  const files = [...(await optionalFiles(generated)), ...(await optionalFiles(trust))];

  return [...new Set(files)].sort();
}

export async function readTufStaticFile(file: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]*\.json$/.test(file)) {
    return undefined;
  }

  const directory = file === "root.json" || file === "revocations.json" ? trust : generated;

  return readFile(new URL(file, directory), "utf8");
}
