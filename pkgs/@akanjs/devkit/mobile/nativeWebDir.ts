import { cp, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { AkanNativeTarget } from "akanjs";
import { trimSlashes } from "akanjs/common";
import { BackgroundPageBuilder } from "../frontendBuild/backgroundPageBuilder";
import { CsrChunks } from "../frontendBuild/csrChunks";
import type { WebOnlyFiles } from "./webOnlyFiles";

export interface NativeWebDirSources {
  /** The target's CSR document, its styles inlined; the chunks it loads are read from beside it. */
  html: string;
  /** The build's own copy of `public/`, already pruned of fonts nothing reads. */
  publicDir?: string;
  /** What of `publicDir` stays out. */
  webOnly?: WebOnlyFiles;
  /** Subset fonts, served from `/_akan/fonts` as the page's `<FontFace>` names them. */
  fontsDir?: string;
  /** Where the build wrote its stylesheets, and beside them the files they name. */
  stylesDir?: string;
  /** The page of the app's `background.ts`, if it has one, and the names of its handlers. */
  backgroundDir?: string;
}

export class NativeWebDir {
  //* The runtime serves its bridge from this prefix and refuses a web root that has one of its own.
  static readonly reservedEntry = "__akan_native";

  constructor(readonly dir: string) {}

  /** What a production build leaves in `dist` for a page that no server serves. */
  static artifactsOf(dist: string): Pick<NativeWebDirSources, "fontsDir" | "stylesDir" | "backgroundDir"> {
    const artifact = path.join(dist, ".akan", "artifact");
    return {
      fontsDir: path.join(artifact, "fonts"),
      stylesDir: path.join(artifact, "styles"),
      backgroundDir: BackgroundPageBuilder.outputDirOf(dist),
    };
  }

  //* A bundle's own code names the global and a single-file document inlines it, so only the tag marks an injection;
  //* it goes first in <head>, ahead of every script, because the page reads it as it boots.
  //? The servers `setServerOrigin` may switch to and the page for what other apps send ride in the page, not the shell,
  //? so an update can change them.
  static injectTarget(
    html: string,
    target: Pick<AkanNativeTarget, "name" | "basePath" | "indexPath" | "incoming">,
    allowedServerOrigins: string[] = [],
  ) {
    if (html.includes(NativeWebDir.#targetTag)) return html;
    const basePath = target.basePath ? trimSlashes(target.basePath) : "";
    const script = `${NativeWebDir.#targetTag}${JSON.stringify({
      name: target.name,
      basePath,
      indexPath: target.indexPath,
      ...(target.incoming ? { incomingPage: target.incoming.page } : {}),
      ...(allowedServerOrigins.length ? { allowedServerOrigins } : {}),
    })};</script>`;
    const head = /<head(?:\s[^<>]*)?>/i.exec(html);
    if (!head) return `${script}\n${html}`;
    const at = head.index + head[0].length;
    return `${html.slice(0, at)}\n${script}${html.slice(at)}`;
  }
  static readonly #targetTag = "<script>window.__AKAN_MOBILE_TARGET__=";

  async clear() {
    await rm(this.dir, { recursive: true, force: true });
    await mkdir(this.dir, { recursive: true });
  }

  /** Rebuilds the folder from scratch and answers its files as web paths: relative, `/`-separated and sorted. */
  async assemble(
    target: AkanNativeTarget,
    { html, publicDir, webOnly, fontsDir, stylesDir, backgroundDir }: NativeWebDirSources,
    allowedServerOrigins: string[] = [],
  ) {
    if (!(await Bun.file(html).exists()))
      throw new Error(`CSR html for native target '${target.name}' not found: ${html}`);
    await this.clear();
    if (publicDir && (await NativeWebDir.#isDir(publicDir)))
      await cp(publicDir, this.dir, {
        recursive: true,
        filter: (source) => !webOnly?.holds(path.relative(publicDir, source)),
      });
    if (fontsDir && (await NativeWebDir.#isDir(fontsDir)))
      await cp(fontsDir, path.join(this.dir, "_akan", "fonts"), { recursive: true });
    if (await NativeWebDir.#isDir(path.join(this.dir, NativeWebDir.reservedEntry)))
      throw new Error(`public/${NativeWebDir.reservedEntry} is reserved for the native runtime.`);
    const document = await Bun.file(html).text();
    await Bun.write(
      path.join(this.dir, "index.html"),
      NativeWebDir.injectTarget(document, target, allowedServerOrigins),
    );
    for (const name of stylesDir ? await readdir(stylesDir).catch(() => []) : [])
      if (document.includes(`/_akan/styles/${name}`))
        await cp(path.join(stylesDir ?? "", name), path.join(this.dir, "_akan", "styles", name));
    for (const chunk of await CsrChunks.reachedFrom(path.dirname(html), document))
      await cp(path.join(path.dirname(html), chunk), path.join(this.dir, chunk));
    if (backgroundDir && (await NativeWebDir.#isDir(backgroundDir))) {
      const { page, handlers } = BackgroundPageBuilder;
      const background = await Bun.file(path.join(backgroundDir, page)).text();
      await Bun.write(
        path.join(this.dir, "_akan", page),
        NativeWebDir.injectTarget(background, target, allowedServerOrigins),
      );
      await cp(path.join(backgroundDir, handlers), path.join(this.dir, "_akan", handlers));
    }
    const files = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: this.dir, onlyFiles: true, dot: true }));
    //? Bun.Glob answers with the platform's separator, so a Windows scan reads `_akan\fonts\…`.
    return files.map((file) => file.split(path.sep).join("/")).sort();
  }

  static async #isDir(dir: string) {
    try {
      return (await stat(dir)).isDirectory();
    } catch {
      // A missing folder is a source the build did not produce, not an error.
      return false;
    }
  }
}
