import path from "node:path";
import type { RouteJsFileSizes } from "./routeJsBudget";

export interface RouteFilesReportData {
  app: string;
  files: { file: string; rawBytes: number; servedBytes: number }[];
  /** By route, the files a page loads first. */
  routes: Record<string, number[]>;
  /** By route, the ones it opens by itself once it has started (`StartOpenings`), for the routes that open any. */
  opened: Record<string, number[]>;
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export class RouteFilesReport {
  //? Under `.akan/cache`: the development server clears the rest of `.akan` when it starts.
  static readonly file = ".akan/cache/route-files.json";

  static build(
    app: string,
    modulesByRoute: Record<string, string[]>,
    sizeByUrl: RouteJsFileSizes,
    openedByRoute: Record<string, string[]> = {},
  ): RouteFilesReportData {
    const urls = [...sizeByUrl.keys()].sort(byCodeUnit);
    const indexOf = new Map(urls.map((url, index) => [url, index]));
    const indexed = (urlsByRoute: Record<string, string[]>) =>
      Object.fromEntries(
        Object.entries(urlsByRoute)
          .sort(([a], [b]) => byCodeUnit(a, b))
          .map(([routeId, routeUrls]) => [
            routeId,
            routeUrls.flatMap((url) => indexOf.get(url) ?? []).sort((a, b) => a - b),
          ]),
      );
    const opening = Object.fromEntries(Object.entries(openedByRoute).filter(([, opened]) => opened.length > 0));
    return {
      app,
      files: urls.map((url) => ({
        file: url,
        rawBytes: sizeByUrl.get(url)?.raw ?? 0,
        servedBytes: sizeByUrl.get(url)?.brotli ?? 0,
      })),
      routes: indexed(modulesByRoute),
      opened: indexed(opening),
    };
  }

  static async write(appDir: string, report: RouteFilesReportData) {
    const { app, files, routes, opened } = report;
    const text = `${JSON.stringify({ app, files, routes, opened })}\n`;
    await Bun.write(path.join(appDir, RouteFilesReport.file), text).catch(() => 0);
  }
}
