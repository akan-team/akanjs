import { existsSync } from "node:fs";
import path from "node:path";
import type { App } from "@akanjs/devkit/command";
import type { VerifyDiagnostic } from "@akanjs/devkit/verify/verifyDiagnostics";
import { VerifyAppProbe } from "./verifyAppProbe";

interface PagesLoad {
  /** Why the bundle itself does not load, which leaves the server without one page. */
  bundle?: string;
  pages: { key: string; message: string }[];
}

/** Loads the server pages a build wrote as the RSC worker does, under the react-server condition. */
export class VerifyPagesLoad {
  static readonly timeoutMs = 60_000;

  static async check(
    app: App,
    artifactDir: string,
    { timeoutMs = VerifyPagesLoad.timeoutMs } = {},
  ): Promise<VerifyDiagnostic[]> {
    const artifact = Bun.file(path.join(artifactDir, "base-artifact.json"));
    if (!(await artifact.exists())) return [];
    const { pagesBundlePath } = (await artifact.json()) as { pagesBundlePath: string };
    const code = `
const messageOf = (error) => (error instanceof Error ? error.message : String(error));
const pages = [];
try {
  const bundle = await import(${JSON.stringify(path.resolve(artifactDir, pagesBundlePath))});
  for (const [key, load] of Object.entries(bundle.pages)) await load().catch((error) => pages.push({ key, message: messageOf(error) }));
  report({ pages });
} catch (error) {
  report({ bundle: messageOf(error), pages });
}
`;
    const outcome = await VerifyAppProbe.run<PagesLoad>(app, code, {
      loading: "the server pages",
      timeoutMs,
      bunArgs: ["--conditions", "react-server"],
      env: { NODE_ENV: "production" },
    });
    const { bundle, pages }: PagesLoad = "report" in outcome ? outcome.report : { bundle: outcome.failure, pages: [] };
    if (bundle !== undefined)
      return [VerifyPagesLoad.#diagnostic("error", null, `No page of ${app.name} would load on the server: ${bundle}`)];
    //? A warning: a module may read what the deployment sets and this computer does not.
    return pages.map(({ key, message }) =>
      VerifyPagesLoad.#diagnostic(
        "warning",
        VerifyPagesLoad.#fileOf(app, key),
        `This page fails as the server loads it: ${message}`,
      ),
    );
  }

  static #diagnostic(severity: VerifyDiagnostic["severity"], file: string | null, message: string): VerifyDiagnostic {
    return { step: "build", file, line: 0, col: 0, code: "akan.pages.load", severity, message };
  }

  static #fileOf(app: App, key: string): string | null {
    const file = path.posix.join("page", key);
    return existsSync(path.join(app.cwdPath, file)) ? `apps/${app.name}/${file}` : null;
  }
}
