import { MissingPackage } from "../lifecycle/missingPackage";
import { StaleModuleLists } from "../lifecycle/staleModuleLists";
import { hasFileExtension } from "../shared/fileExtension";
import { ArtifactRouting } from "../web/artifactRouting";
import type { GatewayConfig } from "./gatewayConfig";
import type { GatewayPageTexts } from "./gatewayPage.dictionary";

/** What the gateway of `akan start` tells of a build or a boot that failed. */
export class DevBuildAnswers {
  readonly #config: Pick<GatewayConfig, "artifactDir" | "prefix">;
  #hasPages = false;
  #failedBuild: string | null = null;

  constructor(config: Pick<GatewayConfig, "artifactDir" | "prefix">) {
    this.#config = config;
  }

  noteBuild({ phase, ok, message }: { phase: string; ok: boolean; message?: string }) {
    if (phase !== "pages") return;
    //? A first build that is good sends no status: its artifact alone tells of it.
    this.#hasPages ||= ok || ArtifactRouting.written(this.#config.artifactDir);
    this.#failedBuild = this.#hasPages ? null : (message ?? "The build failed");
  }

  //? A replica that booted while the first build failed mounts no page, and its empty 404 leaves a browser blank. A 404
  //? the app gave itself names its content type.
  pageInPlaceOf(req: Request, response: Response): GatewayPageTexts | null {
    if (this.#failedBuild === null || response.status !== 404 || response.headers.has("content-type")) return null;
    if (!req.headers.get("accept")?.includes("text/html") || !this.#isPagePath(new URL(req.url).pathname)) return null;
    return {
      heading: ["The app did not build", "앱을 빌드하지 못했습니다"],
      detail: [this.#failedBuild, this.#failedBuild],
      note: this.installNote(this.#failedBuild) ?? [
        "Fix the error and save — this page reloads automatically.",
        "오류를 고쳐 저장하면 이 페이지가 저절로 새로고침됩니다.",
      ],
    };
  }

  #isPagePath(pathname: string): boolean {
    const { prefix } = this.#config;
    return !hasFileExtension(pathname) && !(prefix && `${pathname}/`.startsWith(`${prefix}/`));
  }

  installNote(message: string): GatewayPageTexts["note"] | null {
    const [missing] = MissingPackage.in(message, process.cwd());
    return missing
      ? [
          `Run \`bun install\`, or \`bun add ${missing}\` if no package.json lists it. The dev server then restarts and this page reloads on their own.`,
          `\`bun install\`을 실행하세요. package.json에 없는 패키지라면 \`bun add ${missing}\`를 실행하세요. 그러면 개발 서버가 다시 시작하고 이 페이지도 저절로 새로고침됩니다.`,
        ]
      : null;
  }

  explained(message: string): string {
    return StaleModuleLists.explained(message, process.cwd());
  }
}
