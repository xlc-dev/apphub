import { XMLParser } from "fast-xml-parser";
import parseSpdxExpression from "spdx-expression-parse";

import { developerUrl } from "#pipeline/developer";
import { type DescriptionBlock, appstreamMetadataSchema } from "#pipeline/schema";

type XmlNode = Record<string, XmlNode[] | string | Record<string, string>>;

const parser = new XMLParser({
  preserveOrder: true,
  trimValues: false,
  ignoreAttributes: false,
  attributeNamePrefix: "",
});
const metadataParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  trimValues: true,
  isArray: (name) =>
    [
      "name",
      "summary",
      "category",
      "keyword",
      "mediatype",
      "url",
      "icon",
      "screenshot",
      "image",
      "caption",
      "content_attribute",
    ].includes(name),
});

type SpdxExpression =
  | { license: string; exception?: string }
  | { left: SpdxExpression; conjunction: "and" | "or"; right: SpdxExpression };

const metadataLicenses = new Set([
  "0BSD",
  "BSL-1.0",
  "CC0-1.0",
  "CC-BY-3.0",
  "CC-BY-4.0",
  "CC-BY-SA-3.0",
  "CC-BY-SA-4.0",
  "FSFAP",
  "FSFUL",
  "FTL",
  "GFDL-1.1",
  "GFDL-1.2",
  "GFDL-1.3",
  "MIT",
]);

function isMetadataLicense(expression: SpdxExpression): boolean {
  if ("license" in expression) {
    return !expression.exception && metadataLicenses.has(expression.license);
  }

  if (expression.conjunction === "and") {
    return isMetadataLicense(expression.left) && isMetadataLicense(expression.right);
  }

  return isMetadataLicense(expression.left) || isMetadataLicense(expression.right);
}

function validateMetadataLicense(value: unknown) {
  if (typeof value !== "string") {
    throw new Error("AppStream metadata license is missing");
  }

  const unsuitable = new Error(
    `AppStream metadata license ${value} is not suitable for redistribution`,
  );

  try {
    if (isMetadataLicense(parseSpdxExpression(value) as SpdxExpression)) {
      return;
    }
  } catch {
    throw unsuitable;
  }

  throw unsuitable;
}

function rejectDeclarations(value: string, source: string) {
  if (/<!DOCTYPE|<!ENTITY/i.test(value)) {
    throw new Error(`${source} must not contain document declarations or entities`);
  }
}

function validateXml(value: string, source: string) {
  const elements: string[] = [];
  const tokens = value.matchAll(
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<\/?\s*([A-Za-z_][\w:.-]*)\b[^<>]*>/g,
  );
  let end = 0;
  let roots = 0;
  let tags = 0;

  for (const match of tokens) {
    if (value.slice(end, match.index).includes("<")) {
      throw new Error(`${source} is malformed XML`);
    }

    end = match.index + match[0].length;

    const name = match[1];

    if (!name) {
      continue;
    }

    tags++;

    if (tags > 10_000) {
      throw new Error(`${source} contains too many elements`);
    }

    if (/^<\s*\//.test(match[0])) {
      if (elements.pop() !== name) {
        throw new Error(`${source} is malformed XML`);
      }
      continue;
    }

    if (elements.length === 0) {
      roots++;
    }

    if (!/\/\s*>$/.test(match[0])) {
      elements.push(name);
      if (elements.length > 64) {
        throw new Error(`${source} is nested too deeply`);
      }
    }
  }

  if (value.slice(end).includes("<") || elements.length || roots !== 1) {
    throw new Error(`${source} is malformed XML`);
  }
}

function attributes(node: XmlNode) {
  const value = node[":@"];

  return value && !Array.isArray(value) && typeof value === "object"
    ? (value as Record<string, string>)
    : {};
}

function text(nodes: XmlNode[], allowed: Set<string>) {
  const parts: Array<{ type: "text" | "emphasis" | "code"; value: string }> = [];

  for (const node of nodes) {
    if (typeof node["#text"] === "string") {
      parts.push({ type: "text", value: node["#text"].replace(/\s+/g, " ") });
      continue;
    }

    const name = Object.keys(node)[0];

    if (!name || !allowed.has(name)) {
      throw new Error(`Unsupported AppStream description element: ${name ?? "unknown"}`);
    }

    const value = text(node[name] as XmlNode[], new Set())
      .map((part) => part.value)
      .join("");

    parts.push({ type: name === "em" ? "emphasis" : "code", value });
  }

  if (parts[0]?.type === "text") {
    parts[0].value = parts[0].value.trimStart();
  }

  if (parts.at(-1)?.type === "text") {
    parts.at(-1)!.value = parts.at(-1)!.value.trimEnd();
  }

  return parts.filter(({ value }) => value.length > 0);
}

type DescriptionContent = Extract<DescriptionBlock, { type: "paragraph" }>["content"];

function parseDescriptionDocument(value: string) {
  rejectDeclarations(value, "AppStream descriptions");

  const documentXml = `<description>${value}</description>`;

  validateXml(documentXml, "AppStream descriptions");

  const document = parser.parse(documentXml) as XmlNode[];
  const root = document[0]?.description;

  if (!Array.isArray(root)) {
    throw new Error("AppStream description is missing");
  }

  const blocks: DescriptionBlock[] = [];

  for (const node of root) {
    const name = Object.keys(node)[0];

    if (name === "#text" && typeof node[name] === "string" && node[name].trim().length === 0) {
      continue;
    }

    if (name === "p") {
      if (attributes(node)["xml:lang"] !== undefined) {
        continue;
      }

      blocks.push({
        type: "paragraph",
        content: text(node[name] as XmlNode[], new Set(["em", "code"])),
      });
      continue;
    }

    if (name === "ul" || name === "ol") {
      if (attributes(node)["xml:lang"] !== undefined) {
        continue;
      }

      const items: DescriptionContent[] = [];

      for (const item of node[name] as XmlNode[]) {
        const itemName = Object.keys(item)[0];

        if (
          itemName === "#text" &&
          typeof item[itemName] === "string" &&
          item[itemName].trim().length === 0
        ) {
          continue;
        }

        if (itemName !== "li") {
          throw new Error(`Unsupported AppStream description element: ${itemName ?? "unknown"}`);
        }

        if (attributes(item)["xml:lang"] !== undefined) {
          continue;
        }

        items.push(text(item.li as XmlNode[], new Set(["em", "code"])));
      }

      if (!items.length) {
        throw new Error("AppStream description list is missing default items");
      }

      blocks.push({
        type: name === "ul" ? "unordered-list" : "ordered-list",
        items,
      });
      continue;
    }

    throw new Error(`Unsupported AppStream description element: ${name ?? "unknown"}`);
  }

  return blocks;
}

export function parseDescription(value: string) {
  return parseDescriptionDocument(value);
}

function optionalArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function optionalObjects(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> =>
        Boolean(item && typeof item === "object"),
      )
    : [];
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }

  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function defaultText(value: unknown) {
  const values = Array.isArray(value) ? value : [value];

  for (const item of values) {
    if (typeof item === "string") {
      return item;
    }

    if (!item || typeof item !== "object") {
      continue;
    }

    const entry = item as Record<string, unknown>;

    if (entry["xml:lang"] !== undefined) {
      continue;
    }

    if (typeof entry["#text"] === "string") {
      return entry["#text"];
    }
  }

  return undefined;
}

export function projectLinks(urls: Record<string, unknown>) {
  const types = [
    "bugtracker",
    "help",
    "contact",
    "donation",
    "translate",
    "contribute",
    "faq",
  ] as const;
  const links: Record<string, string> = {};

  for (const type of types) {
    const url = urls[type];

    if (typeof url === "string" && url) {
      links[type] = url;
    }
  }

  return Object.keys(links).length ? links : undefined;
}

function readWarnings(value: unknown) {
  const warnings: string[] = [];

  for (const attribute of optionalObjects(value)) {
    if (typeof attribute.id !== "string") {
      continue;
    }

    const label = attribute.id
      .replaceAll("-", " ")
      .replace(/^./, (character) => character.toUpperCase());
    const text = defaultText(attribute);

    if (text && text !== "none") {
      warnings.push(`${label}: ${text}`);
    }
  }

  return warnings;
}

interface RemoteScreenshot {
  caption: string;
  source: string;
}

function readRemoteScreenshots(value: unknown, appName: string) {
  const screenshots: RemoteScreenshot[] = [];

  for (const screenshot of optionalObjects(value)) {
    const image = optionalObjects(screenshot.image).find(
      (item) =>
        item.type === "source" && item["xml:lang"] === undefined && isHttpsUrl(item["#text"]),
    );
    const source = image?.["#text"];

    if (!isHttpsUrl(source)) {
      continue;
    }

    screenshots.push({
      caption: defaultText(screenshot.caption) ?? `${appName} screenshot`,
      source,
    });

    if (screenshots.length === 10) {
      break;
    }
  }

  return screenshots;
}

function readUrlValues(urls: Array<Record<string, unknown>>) {
  const values: Record<string, string> = {};

  for (const item of urls) {
    if (
      typeof item.type === "string" &&
      typeof item["#text"] === "string" &&
      item["xml:lang"] === undefined
    ) {
      values[item.type] = item["#text"];
    }
  }

  return values;
}

function readComponent(xml: string, expectedId: string) {
  rejectDeclarations(xml, "AppStream XML");
  validateXml(xml, "AppStream XML");

  const parsed = metadataParser.parse(xml) as Record<string, unknown>;

  if (parsed.components) {
    throw new Error("AppStream collection documents are not supported; provide one MetaInfo file");
  }

  const component = parsed.component as Record<string, unknown> | undefined;

  if (!component) {
    throw new Error("AppStream component is missing");
  }

  if (component.type !== "desktop-application") {
    const type = typeof component.type === "string" ? component.type : "unknown";

    throw new Error(`AppStream component has type ${type}, expected desktop-application`);
  }

  if (component.developer_name !== undefined) {
    throw new Error("AppStream developer_name is not supported; use developer/name");
  }

  if (component.mimetypes !== undefined) {
    throw new Error("AppStream mimetypes is not supported; use provides/mediatype");
  }

  validateMetadataLicense(component.metadata_license);

  const id = defaultText(component.id);

  if (id !== expectedId) {
    throw new Error(`AppStream component has id ${id ?? "unknown"}, expected ${expectedId}`);
  }

  return { component, id };
}

export function readAppstreamXml(xml: string, expectedId: string) {
  const { component, id } = readComponent(xml, expectedId);

  const descriptions = [...xml.matchAll(/<description([^>]*)>([\s\S]*?)<\/description>/g)];
  const descriptionMatch = descriptions.find(
    ([, attributes]) => !attributes?.includes("xml:lang="),
  );
  const description = descriptionMatch?.[2];
  const urls = (Array.isArray(component.url) ? component.url : []) as Array<
    Record<string, unknown>
  >;
  const developer = component.developer as Record<string, unknown> | undefined;
  const categories = component.categories as Record<string, unknown> | undefined;
  const keywords = component.keywords as Record<string, unknown> | undefined;
  const provides = component.provides as Record<string, unknown> | undefined;
  const contentRating = component.content_rating as Record<string, unknown> | undefined;
  const screenshots = component.screenshots as Record<string, unknown> | undefined;

  const url = (type: string) =>
    urls.find((item) => item.type === type && item["xml:lang"] === undefined)?.["#text"];

  if (!description) {
    throw new Error("Default AppStream description is missing");
  }

  const descriptionBlocks = parseDescriptionDocument(description);

  if (!descriptionBlocks.length) {
    throw new Error("Default AppStream description is missing");
  }

  const homepage = url("homepage");
  const repository = url("vcs-browser");
  const name = defaultText(component.name);
  const summary = defaultText(component.summary);
  const developerName = defaultText(developer?.name);
  const keywordEntries = Array.isArray(keywords?.keyword) ? keywords.keyword : [];
  const keywordValues = keywordEntries.flatMap((keyword) => {
    const value = defaultText(keyword);

    return value ? [value] : [];
  });
  const mimeTypes = optionalArray(provides?.mediatype);
  const warnings = readWarnings(contentRating?.content_attribute);
  const links = projectLinks(readUrlValues(urls));

  const remoteIcon = optionalObjects(component.icon).find(
    (icon) => icon.type === "remote" && icon["xml:lang"] === undefined && isHttpsUrl(icon["#text"]),
  )?.["#text"] as string | undefined;
  const remoteScreenshots = readRemoteScreenshots(screenshots?.screenshot, name ?? id);

  const metadata = appstreamMetadataSchema.parse({
    id,
    name,
    summary,
    description: descriptionBlocks,
    projectLicense: defaultText(component.project_license),
    developer: {
      name: developerName,
      url: developerUrl(
        typeof repository === "string" ? repository : undefined,
        typeof homepage === "string" ? homepage : "",
      ),
    },
    homepage,
    ...(repository ? { repository } : {}),
    ...(links ? { links } : {}),
    ...(typeof contentRating?.type === "string"
      ? {
          contentRating: {
            scheme: contentRating.type,
            ...(warnings.length ? { warnings } : {}),
          },
        }
      : {}),
    ...(keywordValues.length ? { keywords: keywordValues } : {}),
    categories: optionalArray(categories?.category),
    ...(mimeTypes.length ? { mimeTypes } : {}),
  });

  return {
    metadata,
    media: {
      ...(remoteIcon ? { icon: remoteIcon } : {}),
      ...(remoteScreenshots.length ? { screenshots: remoteScreenshots } : {}),
    },
  };
}
