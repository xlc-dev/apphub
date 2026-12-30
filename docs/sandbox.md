# Sandbox policies

Sandbox policies describe the host access an application needs. AppHub publishes the policy.
Installers and runtimes enforce it.

## Versions

- Version 2 is current. Add `"version": 2` inside `sandbox` to use it.
- Version 1 is the original contract. Manifests without `sandbox.version` use it. `"version": 1` is
  also accepted.

Both versions have the same top-level fields. Version 2 adds `hidraw` and `uinput` devices, scoped
USB device rules, read-only sysfs rules, and blocks `/dev` and host `/proc` paths in filesystem
rules.

Sandbox versions are separate from API and catalog versions. [Versioning](versioning.md) shows what
each API and signed catalog target publishes. API v1 and `catalog.json` only include v1 apps and put
the policy directly in each app. API v2 and `catalog-v2.json` include every app and wrap the policy
in a version envelope:

```json
{
  "version": 2,
  "policy": {
    "network": "none",
    "devices": [{ "category": "hidraw", "vendorId": "1532" }]
  }
}
```

Clients should check `version` first and pick the matching runtime schema. They must not launch an
app whose policy version they do not support. The signed v2 catalog also adds a `sha256` over the
canonical JSON of `{ "version": ..., "policy": ... }`.

## Manifest example

A complete manifest using a version 2 policy:

```json
{
  "appstream": {
    "type": "flathub",
    "id": "org.example.App"
  },
  "addedAt": "2026-08-27",
  "origin": {
    "type": "third-party"
  },
  "releaseSource": {
    "type": "github",
    "repository": "owner/appimage-repository"
  },
  "sandbox": {
    "version": 2,
    "network": "none",
    "display": "wayland",
    "audio": "none",
    "processes": "isolated",
    "ipc": false,
    "filesystem": [
      {
        "location": "documents",
        "access": "read-only"
      }
    ],
    "devices": [
      {
        "category": "hidraw",
        "vendorId": "1532",
        "productId": "00e8"
      }
    ],
    "sessionBus": {
      "access": "none",
      "rules": []
    },
    "systemBus": {
      "access": "none",
      "rules": []
    }
  }
}
```

## Required behavior

Every application receives private writable storage. All other host access is denied unless the
policy allows it. A runtime must refuse to launch when it cannot enforce a requested value. It must
not silently grant broader access.

The baseline sandbox provides:

- A private home directory and temporary directory.
- New user and mount namespaces.
- New PID and IPC namespaces unless the policy requests host access.
- Isolated UTS and cgroup namespaces when the host supports them.
- A new `/proc` and a minimal `/dev`.
- Read-only operating-system files needed to start the application.
- No host network, display, audio, files, devices, or direct D-Bus access.

The runtime is also responsible for making the AppImage payload available without granting extra
host access. It can mount the AppImage before entering the sandbox or use the AppImage runtime's
extract-and-run support.

## Permissions

| Field        | Value                | Required behavior                                              |
| ------------ | -------------------- | -------------------------------------------------------------- |
| `network`    | `none`               | Use an isolated network namespace.                             |
|              | `full`               | Share the host network available to the launching user.        |
| `display`    | `none`               | Expose no display socket.                                      |
|              | `wayland`            | Expose only the active Wayland socket.                         |
|              | `x11`                | Expose only the active X11 socket and its authentication data. |
|              | `wayland-or-x11`     | Prefer Wayland and fall back to X11. Never expose both.        |
| `audio`      | `none`               | Expose no host audio service or audio device.                  |
|              | `full`               | Allow audio input and output through the host audio service.   |
| `processes`  | `isolated`           | Use an isolated PID namespace.                                 |
|              | `full`               | Expose host processes available to the launching user.         |
| `ipc`        | `false`              | Use an isolated IPC namespace.                                 |
|              | `true`               | Share the host IPC namespace.                                  |
| `filesystem` | location and access  | Bind the resolved host location read-only or read-write.       |
| `devices`    | device category list | Expose only devices belonging to the requested categories.     |
| `sessionBus` | bus access object    | Apply the session D-Bus behavior described below.              |
| `systemBus`  | bus access object    | Apply the system D-Bus behavior described below.               |

`full` never grants privileges the launching user does not already have.

### Files

A filesystem rule names either an XDG location or an explicit folder path.

XDG locations are `home`, `desktop`, `documents`, `downloads`, `music`, `pictures`, `public-share`,
`templates`, `videos`, and `removable-media`. A runtime resolves the host user's XDG directories
before entering the sandbox. `home` means the host home directory, not the private app home.

Folder paths start with `~/` to mean the host home directory or with `/` to mean an absolute host
path. Paths are normalized: no `.` or `..` segments, no repeated or trailing separators, and no
control characters. A path is at most 4096 characters. `~user`, a bare `~`, and relative paths
without `~/` are invalid. A policy may contain at most 50 filesystem rules, and locations must be
unique.

Paths are literal and are resolved as the launching user before entering the sandbox. Runtimes must
not expand globs or environment variables and must not follow a symlink outside the resolved
location. A path that does not exist or that the user cannot access must make the runtime refuse to
launch. It must not omit the rule or substitute a named location.

Access is `read-only` or `read-write`. When rules overlap, the more specific rule applies: an exact
path before a parent path, and a path before a named location that contains it. With no filesystem
rules, the app sees only its private storage and the read-only runtime files.

Version 2 also applies these path rules to virtual filesystems. Grant only the host sysfs subtrees
an app needs, read-only. If symlinks cross between subtrees, `/sys` as a whole is allowed. Sysfs
rules are always read-only. Filesystem rules cannot name `/dev` or host `/proc`. Use the device
categories for devices. Process information comes from the sandbox's own `/proc`.

### Devices

Version 2 device categories are `gpu`, `input`, `hidraw`, `uinput`, `camera`, `usb`, `serial`,
`optical`, `fuse`, and `kvm`. Version 1 has the same list without `hidraw` and `uinput`. A runtime
exposes only the host nodes that belong to each requested category. Direct input, HID raw, uinput,
USB, FUSE, and KVM access are powerful. Another field must never imply any of them.

| Category  | Host devices                                                        |
| --------- | ------------------------------------------------------------------- |
| `gpu`     | Graphics devices required by the active driver, normally `/dev/dri` |
| `input`   | All user-accessible devices under `/dev/input`                      |
| `hidraw`  | All user-accessible HID raw devices, normally `/dev/hidraw*`        |
| `uinput`  | `/dev/uinput`                                                       |
| `camera`  | All user-accessible video and media capture devices                 |
| `usb`     | All user-accessible devices under `/dev/bus/usb`                    |
| `serial`  | All user-accessible serial character devices                        |
| `optical` | All user-accessible optical block and matching generic SCSI devices |
| `fuse`    | `/dev/fuse` and the mount permission needed to use it               |
| `kvm`     | `/dev/kvm`                                                          |

Every category exposes only nodes the launching user can access. Runtimes must not change ownership,
permissions, or ACLs to make a device available. If no node in a requested category is accessible,
that category contributes no devices. The rest of the policy still applies. A runtime must refuse to
launch when it does not support a requested category or cannot restrict access to it.

In version 2, a device entry is either a category string or a scoped USB rule. A category string
grants every accessible node in that category. A scoped rule exposes only matching devices:

```json
{ "category": "hidraw", "vendorId": "1532", "productId": "00e8" }
```

`category` must be `input`, `hidraw`, `camera`, `usb`, `serial`, or `optical`. `vendorId` is
required. `productId` is optional. Both are four lowercase hexadecimal digits that match the host
device's USB vendor and product IDs. A scoped rule exposes every matching node and interface. Do
not combine it with the broad category it scopes or with a broader scoped rule for the same category
and vendor ID. Device entries must be unique. Version 1 accepts at most 8 category entries. Version
2 accepts at most 50 entries and only category strings or scoped USB rules.

### D-Bus

Both bus fields use the same object:

```json
{
  "access": "filtered",
  "rules": [{ "name": "org.example.Service", "access": "talk" }]
}
```

- `none` requires an empty `rules` array and exposes no direct access to that bus.
- `filtered` requires at least one rule. A runtime exposes a private proxy socket and applies every
  rule.
- `full` requires an empty `rules` array and exposes the complete bus available to the launching
  user.

Rule names are exact D-Bus well-known names, such as `org.example.Service`. Wildcards are not
supported in any sandbox version. A filtered bus accepts at most 50 rules. Names must be unique and
use 3 to 255 characters of dot-separated elements. Rule access is:

- `see`: the app can discover the name and follow its owner.
- `talk`: `see`, plus sending messages to the name and receiving its broadcasts.
- `own`: `talk`, plus requesting ownership of the name.

These levels map directly to the corresponding `xdg-dbus-proxy` policies. A different proxy must
provide equivalent behavior.

## Portals

Standard desktop portals are baseline desktop integration and are not declared per app. A runtime
keeps the host portal service reachable through a filtered session-bus connection. This does not
grant access to unrelated session-bus names. User approval and the host portal implementation still
control each portal request.

## Versioning

A breaking change to a policy field, category, or access rule needs a new sandbox version. Apps opt
in through their manifest. Existing versions keep their original meaning while they are published.
A version can be retired once no app uses it and clients have migrated.
[Versioning](versioning.md) lists the published contracts, how versions are registered, and how
they are retired.
