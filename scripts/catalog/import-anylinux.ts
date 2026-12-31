import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { type AnyLinuxImportOptions, runAnyLinuxImport } from "#pipeline/anylinux";
import { writeJsonAtomic } from "#pipeline/files";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function reportOption(arguments_: string[]): string | undefined {
  const index = arguments_.indexOf("--report");

  return index >= 0 ? arguments_[index + 1] : undefined;
}

function readOptions(arguments_: string[]): AnyLinuxImportOptions {
  const options: AnyLinuxImportOptions = {
    write: false,
    limit: 25,
    slugs: [],
    report: undefined,
  };

  for (let index = 0; index < arguments_.length; index++) {
    const argument = arguments_[index]!;

    if (argument === "--write") {
      options.write = true;
    } else if (argument === "--limit") {
      const value = arguments_[++index];

      if (value === undefined) {
        throw new Error("--limit requires a non-negative integer");
      }

      options.limit = Number(value);

      if (!Number.isInteger(options.limit) || options.limit < 0) {
        throw new Error("--limit requires a non-negative integer");
      }
    } else if (argument === "--slug") {
      const value = arguments_[++index];

      if (value === undefined) {
        throw new Error("--slug requires a comma-separated slug list");
      }

      options.slugs.push(
        ...value
          .split(",")
          .map((slug) => slug.trim())
          .filter(Boolean),
      );
    } else if (argument === "--report") {
      const value = arguments_[++index];

      if (value === undefined) {
        throw new Error("--report requires a path");
      }

      options.report = value;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  return options;
}

async function main() {
  const arguments_ = process.argv.slice(2);
  let options: AnyLinuxImportOptions | undefined;

  try {
    options = readOptions(arguments_);
    await runAnyLinuxImport(options);
  } catch (error) {
    console.error(`AnyLinux import failed: ${errorMessage(error)}`);

    if (error instanceof Error && error.stack) {
      console.error(error.stack);
    }

    const report = options?.report ?? reportOption(arguments_);

    if (report) {
      await writeJsonAtomic(pathToFileURL(resolve(report)), {
        generatedAt: new Date().toISOString(),
        options: options ? { write: options.write, limit: options.limit } : {},
        error: errorMessage(error),
        totals: {},
        written: [],
        removed: [],
        ready: [],
        skipped: [],
      });
    }

    throw error;
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch {
    process.exitCode = 1;
  }
}
