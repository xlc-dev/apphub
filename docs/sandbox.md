# Sandbox policies

Sandbox policies describe the host access an application needs. AppHub publishes the policy.
Installers and runtimes enforce it.

## Versions

- Version 2 is current. Add `"version": 2` inside `sandbox` to use it.
- Version 1 is the original contract. Manifests without `sandbox.version` use it. `"version": 1` is
  also accepted.

Version 1 has the original top-level fields. Version 2 adds `desktopServices`, `ownership`,
`securityKeys`, `keyring`, `polkit`, `screenshots`, and `screenSharing`, and also adds `drm`,
`hidraw`, and `uinput` devices, scoped USB device rules, filesystem `deny` rules, read-only sysfs
rules, blocked `/run`, `/var/run`, `/tmp`, and `/var/tmp` paths, read-write system-root rejection,
and D-Bus `.*` prefix rules. Version 2 also defines `network: none` as an isolated network
namespace with private loopback up. Version 1 keeps its original behavior.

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
    },
    "desktopServices": {
      "notifications": true,
      "media-controls": false,
      "system-tray": false,
      "accessibility": false,
      "network-information": false,
      "location": false,
      "bluetooth": false,
      "online-accounts": false
    },
    "ownership": {
      "application": true,
      "mediaPlayers": []
    },
    "securityKeys": false,
    "keyring": false,
    "polkit": false,
    "screenshots": false,
    "screenSharing": false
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

| Field             | Value                         | Required behavior                                                                            |
| ----------------- | ----------------------------- | -------------------------------------------------------------------------------------------- |
| `network`         | `none`                        | Use an isolated network namespace with private loopback up.                                  |
|                   | `full`                        | Share the host network available to the launching user.                                      |
| `display`         | `none`                        | Expose no display socket.                                                                    |
|                   | `wayland`                     | Expose only the active Wayland socket.                                                       |
|                   | `x11`                         | Expose only the active X11 socket and its authentication data.                               |
|                   | `wayland-or-x11`              | Prefer Wayland and fall back to X11. Never expose both.                                      |
| `audio`           | `none`                        | Expose no host audio service or audio device.                                                |
|                   | `full`                        | Allow audio input and output through the host audio service.                                 |
| `processes`       | `isolated`                    | Use an isolated PID namespace.                                                               |
|                   | `full`                        | Expose host processes available to the launching user.                                       |
| `ipc`             | `false`                       | Use an isolated IPC namespace.                                                               |
|                   | `true`                        | Share the host IPC namespace.                                                                |
| `filesystem`      | location and access           | Bind the resolved host location read-only or read-write, or deny it.                         |
| `devices`         | device category list          | Expose only devices belonging to the requested categories.                                   |
| `sessionBus`      | bus access object             | Apply the session D-Bus behavior described below.                                            |
| `systemBus`       | bus access object             | Apply the system D-Bus behavior described below.                                             |
| `desktopServices` | service booleans              | Grant or deny each per-app desktop service. Required in version 2.                           |
| `ownership`       | application and media players | Allow owning the app bus name and listed media-player names. Required in version 2.          |
| `securityKeys`    | boolean                       | Allow FIDO2 security keys through the filtered HID report descriptor. Required in version 2. |
| `keyring`         | boolean                       | Allow the desktop keyring service. Required in version 2.                                    |
| `polkit`          | boolean                       | Allow checking the app's own polkit authorization. Required in version 2.                    |
| `screenshots`     | boolean                       | Allow the screenshot portal. Required in version 2.                                          |
| `screenSharing`   | boolean                       | Allow the screen-sharing portal. Required in version 2.                                      |

`full` never grants privileges the launching user does not already have.

`audio: full` grants both playback and recording. The standard host audio socket does not separate
them, so there is no output-only value.

With `network: none`, the runtime creates an isolated network namespace and brings its loopback
interface up. The app can reach services inside its own namespace but no host network.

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

Access is `read-only`, `read-write`, or `deny`. When rules overlap, the more specific rule applies:
an exact path before a parent path, and a path before a named location that contains it. This applies
to grants and denials alike. A more specific grant inside a denied parent exposes that path, and a
more specific deny inside a granted parent hides it.

A `deny` rule subtracts a location from any broader grant. If the denied location is not inside a
granted location, the rule has no effect. Deny rules cannot target system roots. A denied path must
exist on the host; if it does not, the runtime must refuse to launch.

With no filesystem rules, the app sees only its private storage and the read-only runtime files.

Version 2 adds these restrictions:

- Explicit rules cannot target `/run`, `/var/run`, `/tmp`, or `/var/tmp`. Runtimes must keep these
  roots out of any parent grant, such as a read-only `/` rule. Named locations are resolved by the
  runtime; `removable-media` may expose mount points under `/run/media` without exposing the rest
  of `/run`.
- The root `/` is not a valid filesystem location. Read-write rules cannot target the system roots
  `/etc`, `/usr`, `/bin`, `/sbin`, `/lib`, `/lib64`, `/lib32`, `/boot`, `/opt`, or `/var`.
  Read-only rules for those roots are allowed.
- Deny rules cannot target those same system roots. This keeps the runtime's read-only operating
  system files available.

Version 2 also applies these path rules to virtual filesystems. Grant only the host sysfs subtrees
an app needs, read-only. If symlinks cross between subtrees, `/sys` as a whole is allowed. Sysfs
rules cannot be read-write; read-only and deny are allowed. Filesystem rules cannot name `/dev` or
host `/proc`. Use the device categories for devices. Process information comes from the sandbox's
own `/proc`.

### Devices

Version 2 device categories are `gpu`, `drm`, `input`, `hidraw`, `uinput`, `camera`, `usb`,
`serial`, `optical`, `fuse`, and `kvm`. Version 1 has the same list without `drm`, `hidraw`, and
`uinput`. In version 1, `gpu` exposes all graphics devices required by the active driver, including
primary display nodes. In version 2, `gpu` and `drm` are split. A runtime exposes only the host
nodes that belong to each requested category. Direct input, HID raw, uinput, USB, FUSE, and KVM
access are powerful. Another field must never imply any of them.

| Category  | Host devices                                                                                                                                                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gpu`     | GPU acceleration and compute devices: render nodes such as `/dev/dri/renderD*` and driver-specific acceleration or compute nodes such as `/dev/nvidiactl`, `/dev/nvidia-uvm`, `/dev/nvidia*`, `/dev/kfd`, `/dev/mali*`, `/dev/udmabuf`, and `/dev/ntsync`. Does not expose primary display nodes. |
| `drm`     | Primary DRM display nodes such as `/dev/dri/card*` and driver-specific display nodes such as `/dev/nvidia-modeset`. For apps that need direct display control or DRM master.                                                                                                                      |
| `input`   | All user-accessible devices under `/dev/input`                                                                                                                                                                                                                                                    |
| `hidraw`  | All user-accessible HID raw devices, normally `/dev/hidraw*`                                                                                                                                                                                                                                      |
| `uinput`  | `/dev/uinput`                                                                                                                                                                                                                                                                                     |
| `camera`  | All user-accessible video and media capture devices                                                                                                                                                                                                                                               |
| `usb`     | All user-accessible devices under `/dev/bus/usb`                                                                                                                                                                                                                                                  |
| `serial`  | All user-accessible serial character devices                                                                                                                                                                                                                                                      |
| `optical` | All user-accessible optical block and matching generic SCSI devices                                                                                                                                                                                                                               |
| `fuse`    | `/dev/fuse` and the mount permission needed to use it                                                                                                                                                                                                                                             |
| `kvm`     | `/dev/kvm`                                                                                                                                                                                                                                                                                        |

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

Rule names are exact D-Bus well-known names, such as `org.example.Service`, or in version 2 a
prefix ending in `.*`. A prefix rule must have at least three dot-separated elements before `.*`.
For example, `org.example.Service.*` is allowed and matches `org.example.Service`,
`org.example.Service.Helper`, and `org.example.Service.Helper.Sub`, but not
`org.example.ServiceExtra`. `org.example.*` is not allowed because it covers a whole vendor
namespace. Version 1 accepts exact names only.

A filtered bus accepts at most 50 rules. Names must be unique and use 3 to 255 characters of
dot-separated elements. Rule access is:

- `see`: the app can discover the name and follow its owner.
- `talk`: `see`, plus sending messages to the name and receiving its broadcasts.
- `own`: `talk`, plus requesting ownership of the name.

The same access levels apply to prefix rules. These levels map directly to the corresponding
`xdg-dbus-proxy` policies. A different proxy must provide equivalent behavior.

### Desktop services and ownership

Version 2 gives common desktop integration its own per-app fields instead of raw session-bus rules.
Both fields are required in every version 2 policy, even when every value is false or empty.

`desktopServices` is an object with all eight boolean keys:

- `notifications`
- `media-controls`
- `system-tray`
- `accessibility`
- `network-information`
- `location`
- `bluetooth`
- `online-accounts`

`true` grants the service and `false` denies it. A runtime must not grant a service set to `false`.
These fields cover per-app desktop integration only. Baseline portals remain separate and are not
declared per app.

`ownership` is an object with an `application` boolean and a `mediaPlayers` array. `application`
allows the app to own its application bus name. `mediaPlayers` lists the `org.mpris.MediaPlayer2`
names the app may own. Names must be unique, at most 255 characters, and at most 20 entries. A name
must include a specific player element, such as `org.mpris.MediaPlayer2.org.example.App`. A wildcard
may follow a specific player, such as `org.mpris.MediaPlayer2.org.example.App.*`, but the broad
`org.mpris.MediaPlayer2.*` is not allowed.

Version 1 expresses these permissions through `sessionBus` rules. In version 2, a runtime resolves
the app's own application ID and media-player names from the policy and the app metadata, and grants
only the ownership the policy lists.

Version 2 also has five required top-level booleans:

- `securityKeys` allows FIDO2 security keys. A runtime must bind only HID devices whose report
  descriptor declares the FIDO usage page, not every hidraw node.
- `keyring` allows the desktop keyring service.
- `polkit` allows checking the app's own polkit authorization, not registering an authentication
  agent.
- `screenshots` allows the screenshot portal.
- `screenSharing` allows the screen-sharing portal without granting the whole portal service.

These fields are separate from `desktopServices` because they cover device and portal access that
is not a general desktop service. A runtime must not grant a permission set to `false`.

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
