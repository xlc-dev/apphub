import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

function canonicalPath(path: string) {
  const missing: string[] = [];
  let current = path;

  while (true) {
    try {
      return resolve(realpathSync(current), ...missing.reverse());
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }

      const parent = dirname(current);
      if (parent === current) {
        return resolve(path);
      }

      missing.push(basename(current));
      current = parent;
    }
  }
}

const project = canonicalPath(fileURLToPath(new URL("../..", import.meta.url)));

function expandHome(path: string) {
  if (path === "~") {
    return homedir();
  }

  if (path.startsWith("~/")) {
    return resolve(homedir(), path.slice(2));
  }

  return path;
}

export function resolvePrivateKeyDirectory(argument: string) {
  const directory = canonicalPath(resolve(expandHome(argument)));
  const relativeDirectory = relative(project, directory);
  const outsideRepository =
    relativeDirectory === ".." ||
    relativeDirectory.startsWith(`..${sep}`) ||
    isAbsolute(relativeDirectory);

  if (!outsideRepository) {
    throw new Error(`Private key directory must be outside the repository: ${directory}`);
  }

  return directory;
}
