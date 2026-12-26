import { usePage } from "@apps/akan/client";
import { Code, Docs, DocsToc, ExternalLink } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

const ciRecipe = `name: desktop-release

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
    runs-on: \${{ matrix.os }}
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
          CERTIFICATE_P12: \${{ secrets.MACOS_CERTIFICATE_P12_BASE64 }}
          NOTARY_KEY_P8: \${{ secrets.MACOS_NOTARY_KEY_P8_BASE64 }}
        run: |
          echo "$CERTIFICATE_P12" | base64 --decode > "$RUNNER_TEMP/certificate.p12"
          echo "$NOTARY_KEY_P8" | base64 --decode > "$RUNNER_TEMP/AuthKey.p8"
          echo "AKAN_NATIVE_MACOS_CERTIFICATE=$RUNNER_TEMP/certificate.p12" >> "$GITHUB_ENV"
          echo "AKAN_NATIVE_MACOS_NOTARY_KEY=$RUNNER_TEMP/AuthKey.p8" >> "$GITHUB_ENV"
      - name: Windows certificate
        if: runner.os == 'Windows'
        shell: pwsh
        env:
          CERTIFICATE_PFX: \${{ secrets.WINDOWS_CERTIFICATE_PFX_BASE64 }}
        run: |
          [IO.File]::WriteAllBytes("$env:RUNNER_TEMP\\certificate.pfx", [Convert]::FromBase64String($env:CERTIFICATE_PFX))
          "AKAN_NATIVE_WINDOWS_CERTIFICATE=$env:RUNNER_TEMP\\certificate.pfx" >> $env:GITHUB_ENV

      - name: Build, sign and pack (macOS)
        if: runner.os == 'macOS'
        shell: bash
        env:
          AKAN_NATIVE_MACOS_CERTIFICATE_PASSWORD: \${{ secrets.MACOS_CERTIFICATE_PASSWORD }}
          AKAN_NATIVE_MACOS_NOTARY_KEY_ID: \${{ secrets.MACOS_NOTARY_KEY_ID }}
          AKAN_NATIVE_MACOS_NOTARY_ISSUER: \${{ secrets.MACOS_NOTARY_ISSUER }}
        run: akan build-desktop myapp --env main --installer true --arch \${{ matrix.arch }} --sign true --notarize true

      - name: Build, sign and pack (Windows)
        if: runner.os == 'Windows'
        shell: bash
        env:
          AKAN_NATIVE_WINDOWS_CERTIFICATE_PASSWORD: \${{ secrets.WINDOWS_CERTIFICATE_PASSWORD }}
        run: akan build-desktop myapp --env main --installer true --arch \${{ matrix.arch }} --sign true

      - name: Build and pack (Linux)
        if: runner.os == 'Linux'
        run: akan build-desktop myapp --env main --installer true --package deb --arch \${{ matrix.arch }}

      - uses: actions/upload-artifact@v4
        with:
          name: myapp-\${{ runner.os }}-\${{ matrix.arch }}
          path: |
            dist/native/myapp/*/build/*/*.dmg
            dist/native/myapp/*/build/*/*-setup.exe
            dist/native/myapp/*/build/*/*.AppImage
            dist/native/myapp/*/build/*/*.tar.gz
            dist/native/myapp/*/build/*/*.deb
          if-no-files-found: error`;

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 데스크톱 배포 | Akan.js" : "Native: Desktop Release | Akan.js";
    const description =
      lang === "ko"
        ? "데스크톱 앱 서명과 공증, 설치 파일과 CPU 아키텍처 선택, CI 레시피."
        : "Sign and notarize a desktop app, pick installers and CPU architectures, and a CI recipe.";
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
      </>
    );
  })
  .render(() => {
    const { l } = usePage();

    const macosEnv = [
      {
        key: "AKAN_NATIVE_MACOS_IDENTITY",
        desc: l.trans({
          en: "A keychain identity by name (“Developer ID Application: Name (TEAMID)”) or SHA-1. A Mac that already holds the certificate needs only this.",
          ko: "키체인의 인증서 이름(“Developer ID Application: Name (TEAMID)”) 또는 SHA-1입니다. 인증서가 이미 있는 Mac은 이것만 적습니다.",
        }),
      },
      {
        key: "AKAN_NATIVE_MACOS_CERTIFICATE + _PASSWORD",
        desc: l.trans({
          en: "A .p12 file and its password. The build imports it into a keychain of its own and deletes it afterwards: the CI way.",
          ko: ".p12 파일과 비밀번호입니다. 빌드가 자기 키체인에 넣었다가 끝나면 지웁니다. CI에서 쓰는 방식입니다.",
        }),
      },
      {
        key: "AKAN_NATIVE_MACOS_INSTALLER_IDENTITY or AKAN_NATIVE_MACOS_INSTALLER_CERTIFICATE + _PASSWORD",
        desc: l.trans({
          en: "The same two for a `.pkg`, which takes a certificate of its own: a Developer ID Installer.",
          ko: "`.pkg`를 서명할 때 쓰는 같은 두 가지입니다. `.pkg`에는 별도의 Developer ID Installer 인증서가 필요합니다.",
        }),
      },
      {
        key: "AKAN_NATIVE_MACOS_NOTARY_KEY + _KEY_ID + _ISSUER",
        desc: l.trans({
          en: "An App Store Connect API key (the AuthKey_XXXX.p8 file, its key id, the issuer id): the credentials `--notarize` submits and staples with.",
          ko: "App Store Connect API 키(AuthKey_XXXX.p8 파일, 키 ID, 발급자 ID)입니다. `--notarize`가 공증과 staple에 쓰는 자격 증명입니다.",
        }),
      },
      {
        key: "AKAN_NATIVE_MACOS_NOTARY_PROFILE",
        desc: l.trans({
          en: "Instead of the key: a profile `xcrun notarytool store-credentials` saved in the keychain.",
          ko: "키 대신 `xcrun notarytool store-credentials`가 키체인에 저장한 프로필입니다.",
        }),
      },
    ];

    const windowsEnv = [
      {
        key: "AKAN_NATIVE_WINDOWS_CERTIFICATE + _PASSWORD",
        desc: l.trans({ en: "A .pfx file and its password.", ko: ".pfx 파일과 비밀번호입니다." }),
      },
      {
        key: "AKAN_NATIVE_WINDOWS_THUMBPRINT",
        desc: l.trans({
          en: "A certificate in the Windows store by its SHA-1 thumbprint: a USB token's or an HSM's.",
          ko: "Windows 인증서 저장소의 인증서를 SHA-1 지문으로 고릅니다. USB 토큰이나 HSM의 인증서입니다.",
        }),
      },
      {
        key: "AKAN_NATIVE_WINDOWS_SIGN_COMMAND",
        desc: l.trans({
          en: 'Any other signer as a JSON array, run once per file with {file} replaced, e.g. signtool with Azure Trusted Signing: ["signtool","sign","/fd","SHA256","/tr","http://timestamp.acs.microsoft.com","/td","SHA256","/dlib","Azure.CodeSigning.Dlib.dll","/dmdf","metadata.json","{file}"].',
          ko: '다른 서명 도구를 JSON 배열로 적습니다. 파일마다 {file}을 바꿔 한 번씩 실행합니다. 예: Azure Trusted Signing을 쓰는 signtool ["signtool","sign","/fd","SHA256","/tr","http://timestamp.acs.microsoft.com","/td","SHA256","/dlib","Azure.CodeSigning.Dlib.dll","/dmdf","metadata.json","{file}"].',
        }),
      },
      {
        key: "AKAN_NATIVE_WINDOWS_TIMESTAMP_URL",
        desc: l.trans({
          en: "The RFC 3161 timestamp server. Default http://timestamp.digicert.com.",
          ko: "RFC 3161 타임스탬프 서버입니다. 기본은 http://timestamp.digicert.com입니다.",
        }),
      },
    ];

    const installers = [
      {
        os: "macOS",
        file: "<fileName>-<version>-<arch>.dmg",
        desc: l.trans({
          en: "The app beside an Applications link, opening on a drag-to-Applications window with the app's icon on the disk. `native.desktop.dmg` replaces the background (`background`, `background2x`) and moves the window and icons. Signed, notarized and stapled like the app.",
          ko: "앱과 Applications 바로가기가 든 디스크 이미지입니다. 열면 Applications로 끌어다 놓으라는 창이 뜨고, 디스크 아이콘은 앱 아이콘입니다. `native.desktop.dmg`로 배경(`background`, `background2x`)을 바꾸고 창과 아이콘 위치를 옮깁니다. 앱처럼 서명·공증·staple합니다.",
        }),
      },
      {
        os: "macOS",
        file: "<fileName>-<version>-<arch>.pkg",
        desc: l.trans({
          en: "With `--package pkg`: what a company's device management installs into /Applications, without asking anybody. The next `.pkg` updates it, also while it is open, as a `.deb` does: `updates` asks no server there and `app.getInfo().packagedAs` is `pkg`. Give people the dmg.",
          ko: "`--package pkg`로 만듭니다. 회사의 기기 관리가 사용자에게 묻지 않고 /Applications에 설치하는 패키지입니다. 업데이트는 `.deb`처럼 다음 `.pkg`가 하며, 앱이 켜져 있어도 설치됩니다. `updates`는 서버에 묻지 않고, `app.getInfo().packagedAs`는 `pkg`입니다. 개인 사용자에게는 dmg를 줍니다.",
        }),
      },
      {
        os: "Windows",
        file: "<fileName>-<version>-<arch>-setup.exe",
        desc: l.trans({
          en: "A per-user NSIS setup (`/S` installs silently). The setup and the uninstaller it writes are signed too.",
          ko: "사용자 단위 NSIS 설치 프로그램입니다(`/S`면 조용히 설치). 설치 프로그램과 그것이 쓰는 제거 프로그램도 서명합니다.",
        }),
      },
      {
        os: "Windows",
        file: "<fileName>-<version>-<arch>.msix",
        desc: l.trans({
          en: "With `--package msix`: a package for the Microsoft Store, or for a company's device management once you sign it. The next `.msix` updates it, so `updates` asks no server there and `app.getInfo().packagedAs` is `msix`. Windows 11 has the WebView2 Runtime it needs; an older Windows 10 may not.",
          ko: "`--package msix`로 만듭니다. Microsoft Store에 올리거나, 직접 서명해 회사의 기기 관리로 배포하는 패키지입니다. 업데이트는 다음 `.msix`가 하므로 `updates`는 서버에 묻지 않고, `app.getInfo().packagedAs`는 `msix`입니다. 필요한 WebView2 Runtime은 Windows 11에 있지만 오래된 Windows 10에는 없을 수 있습니다.",
        }),
      },
      {
        os: "Linux",
        file: "<fileName>-<version>-<arch>.AppImage",
        desc: l.trans({
          en: "One executable file for any distribution with WebKitGTK 4.1 and GTK 3. The build needs `mksquashfs` (squashfs-tools). An AppImage cannot update itself.",
          ko: "WebKitGTK 4.1과 GTK 3이 있는 어느 배포판에서나 도는 실행 파일 하나입니다. 빌드에는 `mksquashfs`(squashfs-tools)가 필요합니다. AppImage는 스스로 업데이트하지 못합니다.",
        }),
      },
      {
        os: "Linux",
        file: "<fileName>-<version>-<arch>.tar.gz",
        desc: l.trans({
          en: "The app folder with `install.sh`, which installs it for the user in `~/.local/opt/<app id>` with its launcher entry, no root needed. This install takes `updates`; `uninstall.sh --purge` removes its data too.",
          ko: "앱 폴더와 `install.sh`입니다. root 없이 사용자의 `~/.local/opt/<app id>`에 설치하고 런처 항목을 만듭니다. `updates`를 받는 설치이며, `uninstall.sh --purge`는 데이터까지 지웁니다.",
        }),
      },
      {
        os: "Debian · Ubuntu",
        file: "<fileName>-<version>-<arch>.deb",
        desc: l.trans({
          en: "With `--package deb`: a package for every user of the computer, which brings WebKitGTK and GTK. Its package manager updates it, so `updates` asks no server and supports no `download` there, and `app.getInfo().packagedAs` is `deb`. An app open during an upgrade asks to be restarted once it needs a file that is gone (`replacedBy`). Remove a tar.gz install first.",
          ko: "`--package deb`로 만듭니다. 컴퓨터의 모든 사용자가 쓰는 패키지이며 WebKitGTK와 GTK를 함께 설치합니다. 업데이트는 패키지 관리자가 하므로 `updates`는 서버에 묻지 않고 `download`를 지원하지 않으며, `app.getInfo().packagedAs`는 `deb`입니다. 업그레이드할 때 켜져 있던 앱은 없어진 파일이 필요해지면 다시 시작하도록 안내합니다(`replacedBy`). tar.gz로 설치한 앱은 먼저 제거합니다.",
        }),
      },
    ];

    const storeRows = [
      {
        name: "/S",
        desc: l.trans({
          en: "The silent install parameter. The setup shows no window with it.",
          ko: "무인 설치 매개변수입니다. 이것을 주면 설치 프로그램이 창을 띄우지 않습니다.",
        }),
      },
      {
        name: "--sign true",
        desc: l.trans({
          en: "Every program file needs a signature from a certificate authority Windows trusts, not a self-signed one.",
          ko: "모든 프로그램 파일에 Windows가 신뢰하는 인증 기관의 서명이 필요합니다. 자체 서명 인증서는 안 됩니다.",
        }),
      },
      {
        name: "desktop.publisher",
        desc: l.trans({
          en: "The installed app may not show a blank publisher. A signed build warns when this is not set.",
          ko: "설치된 앱의 게시자가 비어 있으면 안 됩니다. 설정하지 않으면 서명 빌드가 경고합니다.",
        }),
      },
      {
        name: 'desktop.webview2: "standalone"',
        desc: l.trans({
          en: "The setup may download nothing while it installs, so it carries the WebView2 Runtime.",
          ko: "설치 중에 아무것도 내려받을 수 없으므로 WebView2 Runtime을 함께 싣습니다.",
        }),
      },
      {
        name: l.trans({ en: "Package URL", ko: "패키지 URL" }),
        desc: l.trans({
          en: "An https address with the version in it, on your own server. Its file never changes afterwards.",
          ko: "버전이 들어간 https 주소이며 직접 호스팅합니다. 제출한 뒤에는 그 파일을 바꾸지 않습니다.",
        }),
      },
      {
        name: l.trans({ en: "Privacy policy", ko: "개인정보 처리방침" }),
        desc: l.trans({
          en: "Its address is asked for in Partner Center, whose account is free.",
          ko: "Partner Center에서 주소를 묻습니다. 계정은 무료입니다.",
        }),
      },
    ];

    const msixRows = [
      {
        name: "desktop.msix.identity",
        desc: l.trans({
          en: "Package/Identity/Name, as Partner Center shows it. Windows keeps an app's data by it: never change it.",
          ko: "Partner Center에 표시된 Package/Identity/Name입니다. Windows가 이 이름으로 앱 데이터를 관리하므로 바꾸지 않습니다.",
        }),
      },
      {
        name: "desktop.msix.publisher",
        desc: l.trans({
          en: "Package/Identity/Publisher. Outside the Store: your certificate's subject, letter for letter.",
          ko: "Package/Identity/Publisher입니다. Store 밖에서 배포하면 인증서의 주체(subject)를 글자 그대로 적습니다.",
        }),
      },
      {
        name: "desktop.publisher",
        desc: l.trans({
          en: "Package/Properties/PublisherDisplayName, the name people see.",
          ko: "Package/Properties/PublisherDisplayName이며 사용자에게 보이는 이름입니다.",
        }),
      },
      {
        name: l.trans({ en: "The app's version", ko: "앱 버전" }),
        desc: l.trans({
          en: "From 1.0.0 up. The build number is not in the package, so each upload needs a new version.",
          ko: "1.0.0 이상입니다. 빌드 번호는 패키지에 들어가지 않으므로 올릴 때마다 버전을 높입니다.",
        }),
      },
    ];

    const envList = (items: { key: string; desc: string }[]) => (
      <ul className="list-disc space-y-1 pl-5">
        {items.map((item) => (
          <li key={item.key}>
            <code>{item.key}</code> — {item.desc}
          </li>
        ))}
      </ul>
    );

    return (
      <Scroll>
        <Scroll.Slide id="desktop-release" title={l.trans({ en: "Desktop Release", ko: "데스크톱 배포" })}>
          <Docs.Title>{l.trans({ en: "Desktop Release", ko: "데스크톱 배포" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A downloaded desktop app must be signed: Gatekeeper refuses an unsigned or un-notarized macOS app, and SmartScreen warns on an unsigned Windows one. `akan build-desktop` signs with `--sign` and notarizes with `--notarize`, using the identity the environment names (the environment alone signs nothing). `--installer true` packs the download, `--arch` picks a Windows or Linux CPU; macOS is Apple silicon only.",
                ko: "내려받는 데스크톱 앱은 서명해야 합니다. Gatekeeper는 서명·공증하지 않은 macOS 앱을 막고, SmartScreen은 서명하지 않은 Windows 프로그램에 경고합니다. `akan build-desktop`은 `--sign`으로 서명하고 `--notarize`로 공증하며, 신원은 환경 변수가 가리키는 것을 씁니다(환경 변수만으로는 서명하지 않습니다). `--installer true`는 내려받을 파일을 만들고 `--arch`는 Windows·Linux CPU를 고르며, macOS는 Apple silicon만 만듭니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan build-desktop myapp --env main --installer true --sign true --notarize true   # macOS
akan build-desktop myapp --env main --installer true --sign true                   # Windows`}
            />
            <Docs.Alert type="info">
              {l.trans({
                en: "A desktop app is built on its own OS: a Mac builds the macOS app, a Windows PC the Windows one. The CI recipe below runs one job per OS instead of cross-compiling.",
                ko: "데스크톱 앱은 그 OS에서 빌드합니다. Mac은 macOS 앱을, Windows PC는 Windows 앱을 만듭니다. 아래 CI 레시피는 교차 빌드 대신 OS마다 작업을 하나씩 돌립니다.",
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>

        <Scroll.Slide id="signing" title={l.trans({ en: "Signing", ko: "서명" })}>
          <Docs.SubTitle>{l.trans({ en: "Signing", ko: "서명" })}</Docs.SubTitle>
          <Docs.Description>
            <Docs.SubSubTitle>macOS</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "`--sign` signs every Mach-O file inside out, server addons and `bin` included, with a Developer ID Application certificate, the hardened runtime and a secure timestamp. The executable gets Bun's JIT entitlements, plus camera or microphone ones when a usage text asks; `native.desktop.entitlements` adds your own and `native.desktop.infoPlist` adds Info.plist entries. `--notarize` submits, staples and checks with `spctl`.",
                ko: "`--sign`은 Developer ID Application 인증서로 모든 Mach-O 파일을 안쪽부터 서명합니다. 서버의 애드온과 `bin`도 포함하며 hardened runtime과 보안 타임스탬프를 붙입니다. 실행 파일은 Bun JIT용 entitlements를 받고, 사용 설명이 요구하면 카메라·마이크 것도 받습니다. `native.desktop.entitlements`로 앱의 것을, `native.desktop.infoPlist`로 사용 설명 같은 Info.plist 항목을 더합니다. `--notarize`는 공증에 내고 staple한 뒤 `spctl`로 확인합니다.",
              })}
            </div>
            {envList(macosEnv)}
            <div>
              {l.trans({
                en: "An entitlement outside `com.apple.security` (a shared keychain group, an iCloud container) also needs a provisioning profile. Make one for Developer ID on Apple's developer site, with the app's bundle id and the certificate you sign with, and name the file in `native.desktop.provisioningProfile`:",
                ko: "`com.apple.security`에 속하지 않는 entitlement(공유 키체인 그룹, iCloud 컨테이너)에는 프로비저닝 프로파일도 필요합니다. Apple 개발자 사이트에서 앱의 번들 ID와 서명에 쓰는 인증서로 Developer ID용 프로파일을 만들고, 그 파일을 `native.desktop.provisioningProfile`에 적습니다:",
              })}
              <ExternalLink
                href="https://developer.apple.com/help/account/reference/supported-capabilities-macos/"
                label={l.trans({
                  en: "See which capabilities Apple gives a Mac app",
                  ko: "Mac 앱이 쓸 수 있는 권한 보기",
                })}
              />
            </div>
            <Code.Snippet
              className="w-full"
              title="akan.config.ts"
              language="typescript"
              code={`native: {
  desktop: {
    provisioningProfile: "native/MyApp.provisionprofile",
    entitlements: { "keychain-access-groups": ["TEAMID.com.example.shared"] },
  },
}`}
            />
            <div>
              {l.trans({
                en: "The signed app carries the profile and says which app and team it is. A profile that does not fit the app, the certificate or an entitlement stops the build. Keep it valid: when it expires, installed copies stop opening until they get a build with a new one.",
                ko: "서명한 앱은 프로파일을 싣고 자기 앱 ID와 팀을 밝힙니다. 프로파일이 앱, 인증서, entitlement 중 하나라도 맞지 않으면 빌드가 멈춥니다. 만료되지 않게 관리하세요. 만료되면 이미 설치된 앱도 새 프로파일을 실은 빌드를 받을 때까지 열리지 않습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "With a profile the app can also keep a guarded secret, which macOS hands out only after Touch ID or the user's password. It needs no entitlement of its own:",
                ko: "프로파일이 있으면 잠근 비밀 값도 둘 수 있습니다. macOS가 Touch ID나 사용자의 암호를 확인한 뒤에만 내주는 값이며, entitlement를 따로 적지 않아도 됩니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="webkit/useVault.tsx"
              language="typescript"
              code={`import { secureStorage } from "akanjs/client/native/secure-storage";

export const useVault = () => ({
  supported: secureStorage.isSupported("setLocked"),
  keep: (value: string) => secureStorage.setLocked({ key: "vault", value }),
  // macOS asks: "MyApp is trying to open your vault."
  open: () => secureStorage.getLocked({ key: "vault", reason: "open your vault" }),
});`}
            />
            <div>
              {l.trans({
                en: "Without a profile, `isSupported` is false and both calls reject with `UNSUPPORTED`, as they do in a build without `--sign` and, for now, on Windows and Linux. A phone needs the `biometric` plugin instead of a profile. Plain secrets work the same in every build.",
                ko: "프로파일이 없으면 `isSupported`는 false이고 두 호출은 `UNSUPPORTED`로 거부됩니다. `--sign` 없는 빌드와, 아직은 Windows와 Linux에서도 같습니다. 휴대폰에서는 프로파일 대신 `biometric` 플러그인이 필요합니다. 일반 비밀 값은 어느 빌드에서나 똑같이 동작합니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "`remove` and `clear` delete guarded secrets too, and `keys` does not list them. The user needs a password on the Mac; taking it away deletes them. We have not yet tried this with a real Apple certificate.",
                ko: "`remove`와 `clear`는 잠근 값도 지우고, `keys`에는 나오지 않습니다. Mac 사용자에게 암호가 있어야 하며, 암호를 없애면 잠근 값도 지워집니다. 실제 Apple 인증서로는 아직 시험하지 않았습니다.",
              })}
            </div>
            <Docs.SubSubTitle>Windows</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "With `--sign`, Authenticode signs every PE file of the app — the executable, its DLL, the server's addons and `bin` — SHA-256 with an RFC 3161 timestamp, and verifies them. signtool comes from the Windows SDK (`AKAN_NATIVE_SIGNTOOL` names another).",
                ko: "`--sign`을 주면 Authenticode로 앱의 모든 PE 파일(실행 파일, DLL, 서버의 애드온과 `bin`)을 SHA-256과 RFC 3161 타임스탬프로 서명하고 확인합니다. signtool은 Windows SDK의 것을 씁니다(`AKAN_NATIVE_SIGNTOOL`로 다른 것을 고릅니다).",
              })}
            </div>
            {envList(windowsEnv)}
            <Docs.Alert type="warning">
              {l.trans({
                en: "An update release must be signed the same way: the updater checks the installed app's signature, so a signed installed app accepts only a release `akan publish-update --sign` signed with the same identity.",
                ko: "업데이트 릴리스도 같은 방식으로 서명해야 합니다. 업데이터가 설치된 앱의 서명을 확인하므로, 서명된 설치 앱은 `akan publish-update --sign`으로 같은 신원으로 서명한 릴리스만 받습니다.",
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>

        <Scroll.Slide id="installers" title={l.trans({ en: "Installers And CPU", ko: "설치 파일과 CPU" })}>
          <Docs.SubTitle>{l.trans({ en: "Installers And CPU", ko: "설치 파일과 CPU" })}</Docs.SubTitle>
          <Docs.Description>
            <ul className="list-disc space-y-1 pl-5">
              {installers.map((item) => (
                <li key={item.file}>
                  <strong>{item.os}</strong> · <code>{item.file}</code> — {item.desc}
                </li>
              ))}
            </ul>
            <div>
              {l.trans({
                en: "`--arch arm64` or `--arch x64` builds a Windows or Linux app for that CPU of the OS: the Rust library, Bun's executable, the server's `bun install --cpu` and each `bin` file follow it. A macOS app opens on macOS 15.4 and later, on Apple silicon (arm64) only; Intel Macs are not a target.",
                ko: "`--arch arm64` 또는 `--arch x64`는 Windows·Linux 앱을 그 OS의 해당 CPU용으로 빌드합니다. Rust 라이브러리, Bun 실행 파일, 서버의 `bun install --cpu`, `bin` 파일이 모두 따릅니다. macOS 앱은 Apple silicon(arm64)의 macOS 15.4 이상에서 열리며, Intel Mac은 대상이 아닙니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "A Linux app runs on systems whose glibc is at least as new as the building computer's: build it on the oldest one you support.",
                ko: "Linux 앱은 glibc가 빌드한 컴퓨터만큼 새 것인 시스템에서만 돕니다. 지원할 가장 오래된 시스템에서 빌드하세요.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>

        <Scroll.Slide id="microsoft-store" title="Microsoft Store">
          <Docs.SubTitle>Microsoft Store</Docs.SubTitle>
          <Docs.Description>
            <div>
              {l.trans({
                en: "The Store takes the app in two ways: as an `.msix` it hosts, signs and updates, or as the address of the setup program you sign and host yourself.",
                ko: "Store에 올리는 방법은 두 가지입니다. `.msix`는 Store가 호스팅·서명·업데이트를 맡고, 설치 프로그램은 직접 서명하고 호스팅해 그 주소를 적습니다.",
              })}
            </div>
            <Docs.SubSubTitle>.msix</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "In Partner Center make an MSIX or PWA app, copy its names from Product management > Product identity into `native.desktop.msix`, and upload what `--package msix` makes. It needs no certificate.",
                ko: "Partner Center에서 MSIX 또는 PWA 앱을 만들고, Product management > Product identity의 이름을 `native.desktop.msix`에 옮긴 뒤 `--package msix`가 만든 파일을 올립니다. 인증서는 필요 없습니다.",
              })}
              <ExternalLink
                href="https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements"
                label={l.trans({ en: "Open Microsoft's MSIX requirements", ko: "Microsoft MSIX 요구 사항 열기" })}
              />
            </div>
            <Code.Snippet
              className="w-full"
              title="akan.config.ts"
              language="typescript"
              code={`native: {
  desktop: {
    publisher: "Acme Ltd",
    msix: { identity: "12345Acme.MyApp", publisher: "CN=01234567-89AB-CDEF-0123-456789ABCDEF" },
  },
}`}
            />
            <Docs.IntroTable type={l.trans({ en: "Setting", ko: "항목" })} items={msixRows} />
            <div>
              {l.trans({
                en: "Windows runs such an app from a folder it cannot write, and removes what the app keeps in AppData together with the app. Data that should outlive it belongs on a server or in a folder the person picks.",
                ko: "이 앱은 쓸 수 없는 폴더에서 실행되며, 앱을 제거하면 AppData에 둔 데이터도 함께 지워집니다. 남아야 하는 데이터는 서버나 사용자가 고른 폴더에 둡니다.",
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "The setup program", ko: "설치 프로그램" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "In Partner Center make an MSI or EXE app and give the address of the `-setup.exe`. Microsoft's rules ask for:",
                ko: "Partner Center에서 MSI 또는 EXE 앱을 만들고 `-setup.exe`의 주소를 적습니다. Microsoft의 규칙이 요구하는 것입니다:",
              })}
              <ExternalLink
                href="https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msi/app-package-requirements"
                label={l.trans({ en: "Open Microsoft's package requirements", ko: "Microsoft 패키지 요구 사항 열기" })}
              />
            </div>
            <Docs.IntroTable type={l.trans({ en: "Setting", ko: "항목" })} items={storeRows} />
            <div>
              {l.trans({
                en: "The Store does not update an app installed by its setup program: `updates` goes on doing it. New people get the version whose address you submitted last.",
                ko: "설치 프로그램으로 올린 앱은 Store가 업데이트하지 않으므로 `updates`가 계속 맡습니다. 새로 설치하는 사람은 마지막으로 제출한 주소의 버전을 받습니다.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>

        <Scroll.Slide id="mac-app-store" title="Mac App Store">
          <Docs.SubTitle>Mac App Store</Docs.SubTitle>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Akan makes no app for this store yet. Every app there runs in Apple's App Sandbox. It cannot update itself, open a file in the person's folders that they did not pick, or run `git` and tools from Homebrew. The dmg and the pkg have none of these limits.",
                ko: "이 스토어에 올릴 앱은 아직 만들지 않습니다. 이 스토어의 앱은 모두 Apple의 App Sandbox 안에서 돕니다. 스스로 업데이트하거나, 사용자 폴더에서 사용자가 고르지 않은 파일을 열거나, `git`과 Homebrew로 설치한 도구를 실행할 수 없습니다. dmg와 pkg에는 이런 제한이 없습니다.",
              })}
              <ExternalLink
                href="https://developer.apple.com/app-store/review/guidelines/#2.4.5"
                label={l.trans({
                  en: "Open Apple's rules for Mac apps (2.4.5)",
                  ko: "Apple의 Mac 앱 규칙(2.4.5) 열기",
                })}
              />
            </div>
          </Docs.Description>
        </Scroll.Slide>

        <Scroll.Slide id="native-addons" title={l.trans({ en: "Native Addons", ko: "네이티브 애드온" })}>
          <Docs.SubTitle>{l.trans({ en: "Native Addons", ko: "네이티브 애드온" })}</Docs.SubTitle>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A server package's `.node` addon needs a binary for the target OS and CPU that links nothing outside the system, such as a ROS install under /opt or Homebrew. One that compiles at install goes in `trustedDependencies`, since Bun skips an untrusted package's install script. The build stops and lists any addon that would fail on a user's computer.",
                ko: "서버 패키지의 `.node` 애드온에는 대상 OS·CPU용 바이너리가 있어야 하고, /opt의 ROS나 Homebrew처럼 시스템 밖의 라이브러리를 링크하면 안 됩니다. 설치하며 컴파일하는 패키지는 `trustedDependencies`에 적습니다. Bun은 신뢰하지 않은 패키지의 설치 스크립트를 돌리지 않기 때문입니다. 빌드는 사용자 컴퓨터에서 실패할 애드온을 나열하고 멈춥니다.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>

        <Scroll.Slide id="ci-recipe" title={l.trans({ en: "CI Recipe", ko: "CI 레시피" })}>
          <Docs.SubTitle>{l.trans({ en: "CI Recipe", ko: "CI 레시피" })}</Docs.SubTitle>
          <Docs.Description>
            <div>
              {l.trans({
                en: "One job per OS on GitHub Actions: install, build, sign, pack and upload. Store the certificate and the notary key base64-encoded in repository secrets; each is written to the runner's temp folder and named by its variable, and no password reaches a file.",
                ko: "GitHub Actions에서 OS마다 작업 하나로 설치·빌드·서명·포장·업로드합니다. 인증서와 공증 키는 base64로 저장소 secret에 넣습니다. 각각 러너의 임시 폴더에 파일로 쓰고 변수로 넘기며, 비밀번호는 어떤 파일에도 남지 않습니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title=".github/workflows/desktop-release.yml"
              language="yaml"
              code={ciRecipe}
            />
            <Docs.Alert type="info">
              {l.trans({
                en: "Replace myapp with the app's name and give the env its server configuration as the image's deployment does. macOS runners carry codesign and notarytool, Windows runners the Windows SDK's signtool and NSIS.",
                ko: "myapp을 앱 이름으로 바꾸고, 이미지 배포처럼 서버 설정 env를 준비합니다. macOS 러너에는 codesign·notarytool이, Windows 러너에는 Windows SDK의 signtool과 NSIS가 있습니다.",
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
