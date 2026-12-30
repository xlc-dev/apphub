export function formatBytes(bytes: number) {
  const units = ["B", "KiB", "MiB", "GiB"];
  let value = bytes;
  let unit = units[0]!;

  for (let index = 1; value >= 1024 && index < units.length; index++) {
    value /= 1024;
    unit = units[index]!;
  }

  return `${value >= 10 || unit === "B" ? value.toFixed(0) : value.toFixed(1)} ${unit}`;
}

export function formatVersion(version: string) {
  return version.split("@", 1)[0]!.replace(/^v(?=\d)/, "");
}

const technicalAcronyms = new Set(["drm", "fuse", "gpu", "kvm", "usb"]);

const specialLabels: Record<string, string> = {
  hidraw: "HID raw",
  uinput: "uinput",
};

export function formatValue(value: string) {
  return value.replaceAll("-", " ");
}

export function formatLabel(value: string) {
  if (value in specialLabels) {
    return specialLabels[value]!;
  }

  if (technicalAcronyms.has(value)) {
    return value.toUpperCase();
  }

  const formatted = formatValue(value);

  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function formatCapabilityValue(value: string) {
  if (value === "true") {
    return "Yes";
  }
  if (value === "false") {
    return "No";
  }

  return formatLabel(value);
}
