# Desktop Release

- Source: /cheatsheet/mobile/desktop-release
- Mirror: /llms/pages/cheatsheet/mobile/desktop-release.md
- Section: cheatsheet
- Category: Native
- Priority: P2

## Headings

- Desktop Release (#desktop-release)
- Signing (#signing)
- Installers And CPU (#installers)
- Microsoft Store (#microsoft-store)
- Mac App Store (#mac-app-store)
- Native Addons (#native-addons)
- CI Recipe (#ci-recipe)

## Content

### Desktop Release

A downloaded desktop app must be signed: Gatekeeper refuses an unsigned or un-notarized macOS app, and SmartScreen warns on an unsigned Windows one. `akan build-desktop` signs with `--sign` and notarizes with `--notarize`, using the identity the environment names (the environment alone signs nothing). `--installer true` packs the download, `--arch` picks a Windows or Linux CPU; macOS is Apple silicon only.

**Terminal**

```bash
akan build-desktop myapp --env main --installer true --sign true --notarize true   # macOS
akan build-desktop myapp --env main --installer true --sign true                   # Windows
```

A desktop app is built on its own OS: a Mac builds the macOS app, a Windows PC the Windows one. The CI recipe below runs one job per OS instead of cross-compiling.

### Signing

`--sign` signs every Mach-O file inside out, server addons and `bin` included, with a Developer ID Application certificate, the hardened runtime and a secure timestamp. The executable gets Bun's JIT entitlements, plus camera or microphone ones when a usage text asks; `native.desktop.entitlements` adds your own and `native.desktop.infoPlist` adds Info.plist entries. `--notarize` submits, staples and checks with `spctl`.

- AKAN_NATIVE_MACOS_IDENTITY: A keychain identity by name (“Developer ID Application: Name (TEAMID)”) or SHA-1. A Mac that already holds the certificate needs only this.

- AKAN_NATIVE_MACOS_CERTIFICATE + _PASSWORD: A .p12 file and its password. The build imports it into a keychain of its own and deletes it afterwards: the CI way.

- AKAN_NATIVE_MACOS_INSTALLER_IDENTITY or AKAN_NATIVE_MACOS_INSTALLER_CERTIFICATE + _PASSWORD: The same two for a `.pkg`, which takes a certificate of its own: a Developer ID Installer.

- AKAN_NATIVE_MACOS_NOTARY_KEY + _KEY_ID + _ISSUER: An App Store Connect API key (the AuthKey_XXXX.p8 file, its key id, the issuer id): the credentials `--notarize` submits and staples with.

- AKAN_NATIVE_MACOS_NOTARY_PROFILE: Instead of the key: a profile `xcrun notarytool store-credentials` saved in the keychain.

With `--sign`, Authenticode signs every PE file of the app — the executable, its DLL, the server's addons and `bin` — SHA-256 with an RFC 3161 timestamp, and verifies them. signtool comes from the Windows SDK (`AKAN_NATIVE_SIGNTOOL` names another).

- AKAN_NATIVE_WINDOWS_CERTIFICATE + _PASSWORD: A .pfx file and its password.

- AKAN_NATIVE_WINDOWS_THUMBPRINT: A certificate in the Windows store by its SHA-1 thumbprint: a USB token's or an HSM's.

- AKAN_NATIVE_WINDOWS_SIGN_COMMAND: Any other signer as a JSON array, run once per file with {file} replaced, e.g. signtool with Azure Trusted Signing: ["signtool","sign","/fd","SHA256","/tr","http://timestamp.acs.microsoft.com","/td","SHA256","/dlib","Azure.CodeSigning.Dlib.dll","/dmdf","metadata.json","{file}"].

- AKAN_NATIVE_WINDOWS_TIMESTAMP_URL: The RFC 3161 timestamp server. Default http://timestamp.digicert.com.

An update release must be signed the same way: the updater checks the installed app's signature, so a signed installed app accepts only a release `akan publish-update --sign` signed with the same identity.

### Installers And CPU

- macOS — <fileName>-<version>-<arch>.dmg — The app beside an Applications link, opening on a drag-to-Applications window with the app's icon on the disk. `native.desktop.dmg` replaces the background (`background`, `background2x`) and moves the window and icons. Signed, notarized and stapled like the app.

- macOS — <fileName>-<version>-<arch>.pkg — With `--package pkg`: what a company's device management installs into /Applications, without asking anybody. The next `.pkg` updates it, also while it is open, as a `.deb` does: `updates` asks no server there and `app.getInfo().packagedAs` is `pkg`. Give people the dmg.

- Windows — <fileName>-<version>-<arch>-setup.exe — A per-user NSIS setup (`/S` installs silently). The setup and the uninstaller it writes are signed too.

- Windows — <fileName>-<version>-<arch>.msix — With `--package msix`: a package for the Microsoft Store, or for a company's device management once you sign it. The next `.msix` updates it, so `updates` asks no server there and `app.getInfo().packagedAs` is `msix`. Windows 11 has the WebView2 Runtime it needs; an older Windows 10 may not.

- Linux — <fileName>-<version>-<arch>.AppImage — One executable file for any distribution with WebKitGTK 4.1 and GTK 3. The build needs `mksquashfs` (squashfs-tools). An AppImage cannot update itself.

- Linux — <fileName>-<version>-<arch>.tar.gz — The app folder with `install.sh`, which installs it for the user in `~/.local/opt/<app id>` with its launcher entry, no root needed. This install takes `updates`; `uninstall.sh --purge` removes its data too.

- Debian · Ubuntu — <fileName>-<version>-<arch>.deb — With `--package deb`: a package for every user of the computer, which brings WebKitGTK and GTK. Its package manager updates it, so `updates` asks no server and supports no `download` there, and `app.getInfo().packagedAs` is `deb`. An app open during an upgrade asks to be restarted once it needs a file that is gone (`replacedBy`). Remove a tar.gz install first.

`--arch arm64` or `--arch x64` builds a Windows or Linux app for that CPU of the OS: the Rust library, Bun's executable, the server's `bun install --cpu` and each `bin` file follow it. A macOS app is Apple silicon (arm64) only; Intel Macs are not a target.

A Linux app runs on systems whose glibc is at least as new as the building computer's: build it on the oldest one you support.

### Microsoft Store

The Store takes the app in two ways: as an `.msix` it hosts, signs and updates, or as the address of the setup program you sign and host yourself.

In Partner Center make an MSIX or PWA app, copy its names from Product management > Product identity into `native.desktop.msix`, and upload what `--package msix` makes. It needs no certificate.

Open Microsoft's MSIX requirements

**akan.config.ts**

```typescript
native: {
  desktop: {
    publisher: "Acme Ltd",
    msix: { identity: "12345Acme.MyApp", publisher: "CN=01234567-89AB-CDEF-0123-456789ABCDEF" },
  },
}
```

Setting

- desktop.msix.identity: Package/Identity/Name, as Partner Center shows it. Windows keeps an app's data by it: never change it.

- desktop.msix.publisher: Package/Identity/Publisher. Outside the Store: your certificate's subject, letter for letter.

- desktop.publisher: Package/Properties/PublisherDisplayName, the name people see.

- The app's version: From 1.0.0 up. The build number is not in the package, so each upload needs a new version.

Windows runs such an app from a folder it cannot write, and removes what the app keeps in AppData together with the app. Data that should outlive it belongs on a server or in a folder the person picks.

The setup program

In Partner Center make an MSI or EXE app and give the address of the `-setup.exe`. Microsoft's rules ask for:

Open Microsoft's package requirements

- /S: The silent install parameter. The setup shows no window with it.

- --sign true: Every program file needs a signature from a certificate authority Windows trusts, not a self-signed one.

- desktop.publisher: The installed app may not show a blank publisher. A signed build warns when this is not set.

- desktop.webview2: "standalone": The setup may download nothing while it installs, so it carries the WebView2 Runtime.

- Package URL: An https address with the version in it, on your own server. Its file never changes afterwards.

- Privacy policy: Its address is asked for in Partner Center, whose account is free.

The Store does not update an app installed by its setup program: `updates` goes on doing it. New people get the version whose address you submitted last.

### Mac App Store

Akan makes no app for this store yet. Every app there runs in Apple's App Sandbox. It cannot update itself, open a file in the person's folders that they did not pick, or run `git` and tools from Homebrew. The dmg and the pkg have none of these limits.

Open Apple's rules for Mac apps (2.4.5)

### Native Addons

A server package's `.node` addon needs a binary for the target OS and CPU that links nothing outside the system, such as a ROS install under /opt or Homebrew. One that compiles at install goes in `trustedDependencies`, since Bun skips an untrusted package's install script. The build stops and lists any addon that would fail on a user's computer.

### CI Recipe

One job per OS on GitHub Actions: install, build, sign, pack and upload. Store the certificate and the notary key base64-encoded in repository secrets; each is written to the runner's temp folder and named by its variable, and no password reaches a file.

**.github/workflows/desktop-release.yml**

```yaml
name: desktop-release

on:
  push:
    tags: ["v*"]
  workflow_dispatch:

jobs:
  desktop:
    strategy:
      fail-fast: false
      matrix:
        include:
          - { os: macos-15, arch: arm64 }
          - { os: windows-2025, arch: x64 }
          - { os: ubuntu-24.04, arch: x64 }
          - { os: ubuntu-24.04-arm, arch: arm64 }
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v5
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: 1.5.0
      - name: Install dependencies and the matching akan CLI
        shell: bash
        run: |
          bun install --frozen-lockfile
          bun add -g "@akanjs/cli@$(bun -e 'console.info(require("./package.json").dependencies.akanjs)')"

      - name: Linux packages (WebKitGTK, squashfs-tools)
        if: runner.os == 'Linux'
        run: |
          sudo apt-get update
          sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev squashfs-tools

      - name: macOS certificate and notary key
        if: runner.os == 'macOS'
        shell: bash
        env:
          CERTIFICATE_P12: ${{ secrets.MACOS_CERTIFICATE_P12_BASE64 }}
          NOTARY_KEY_P8: ${{ secrets.MACOS_NOTARY_KEY_P8_BASE64 }}
        run: |
          echo "$CERTIFICATE_P12" | base64 --decode > "$RUNNER_TEMP/certificate.p12"
          echo "$NOTARY_KEY_P8" | base64 --decode > "$RUNNER_TEMP/AuthKey.p8"
          echo "AKAN_NATIVE_MACOS_CERTIFICATE=$RUNNER_TEMP/certificate.p12" >> "$GITHUB_ENV"
          echo "AKAN_NATIVE_MACOS_NOTARY_KEY=$RUNNER_TEMP/AuthKey.p8" >> "$GITHUB_ENV"
      - name: Windows certificate
        if: runner.os == 'Windows'
        shell: pwsh
        env:
          CERTIFICATE_PFX: ${{ secrets.WINDOWS_CERTIFICATE_PFX_BASE64 }}
        run: |
          [IO.File]::WriteAllBytes("$env:RUNNER_TEMP\certificate.pfx", [Convert]::FromBase64String($env:CERTIFICATE_PFX))
          "AKAN_NATIVE_WINDOWS_CERTIFICATE=$env:RUNNER_TEMP\certificate.pfx" >> $env:GITHUB_ENV

      - name: Build, sign and pack (macOS)
        if: runner.os == 'macOS'
        shell: bash
        env:
          AKAN_NATIVE_MACOS_CERTIFICATE_PASSWORD: ${{ secrets.MACOS_CERTIFICATE_PASSWORD }}
          AKAN_NATIVE_MACOS_NOTARY_KEY_ID: ${{ secrets.MACOS_NOTARY_KEY_ID }}
          AKAN_NATIVE_MACOS_NOTARY_ISSUER: ${{ secrets.MACOS_NOTARY_ISSUER }}
        run: akan build-desktop myapp --env main --installer true --arch ${{ matrix.arch }} --sign true --notarize true

      - name: Build, sign and pack (Windows)
        if: runner.os == 'Windows'
        shell: bash
        env:
          AKAN_NATIVE_WINDOWS_CERTIFICATE_PASSWORD: ${{ secrets.WINDOWS_CERTIFICATE_PASSWORD }}
        run: akan build-desktop myapp --env main --installer true --arch ${{ matrix.arch }} --sign true

      - name: Build and pack (Linux)
        if: runner.os == 'Linux'
        run: akan build-desktop myapp --env main --installer true --package deb --arch ${{ matrix.arch }}

      - uses: actions/upload-artifact@v4
        with:
          name: myapp-${{ runner.os }}-${{ matrix.arch }}
          path: |
            dist/native/myapp/*/build/*/*.dmg
            dist/native/myapp/*/build/*/*-setup.exe
            dist/native/myapp/*/build/*/*.AppImage
            dist/native/myapp/*/build/*/*.tar.gz
            dist/native/myapp/*/build/*/*.deb
          if-no-files-found: error
```

Replace myapp with the app's name and give the env its server configuration as the image's deployment does. macOS runners carry codesign and notarytool, Windows runners the Windows SDK's signtool and NSIS.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

