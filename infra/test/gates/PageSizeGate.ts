import path from "node:path";
import { RouteFilesReport, type RouteFilesReportData } from "@akanjs/devkit/app/routeFilesReport";
import type { Gate, GateReference, GateRow, Measurements } from "./gate";
import { SizeLimit } from "./SizeLimit";

/**
 * What each page of the built apps loads first, and what it opens by itself once it has started, as a browser receives
 * it. Every page is held against the same page of the base; the record holds an app's middle and largest page alone.
 */
export class PageSizeGate implements Gate {
  readonly name = "page-size";
  static readonly apps = ["minimal", "akan"];
  static readonly #shown = 5;
  static readonly #route = /^\S+ \/\S*(?: opens)?$/;
  readonly #root: string;
  readonly #apps: string[];

  constructor(root: string, apps = PageSizeGate.apps) {
    this.#root = root;
    this.#apps = apps;
  }

  async measure(): Promise<Measurements> {
    const measured: Measurements = {};
    for (const app of this.#apps) Object.assign(measured, await this.#pagesOf(app));
    return measured;
  }

  async #pagesOf(app: string): Promise<Measurements> {
    const report = Bun.file(path.join(this.#root, "apps", app, RouteFilesReport.file));
    if (!(await report.exists()))
      throw new Error(`${report.name} is missing: run \`bun run akan build ${app}\` first, or pass --build`);
    const { files, routes, opened } = (await report.json()) as RouteFilesReportData;
    const bytesOf = (held: number[] = []) => held.reduce((sum, file) => sum + (files[file]?.servedBytes ?? 0), 0);
    const measured: Measurements = {};
    const summarize = (what: string, values: number[]) => {
      const inOrder = values.toSorted((a, b) => a - b);
      measured[`${app} page ${what} (median)`] = inOrder[Math.floor(inOrder.length / 2)] ?? 0;
      measured[`${app} page ${what} (most)`] = inOrder.at(-1) ?? 0;
    };
    const pages = Object.entries(routes);
    summarize(
      "files",
      pages.map(([, held]) => held.length),
    );
    summarize(
      "JS",
      pages.map(([, held]) => bytesOf(held)),
    );
    summarize(
      "opens",
      pages.map(([route]) => bytesOf(opened[route])),
    );
    for (const [route, held] of pages) {
      measured[`${app} ${route}`] = bytesOf(held);
      measured[`${app} ${route} opens`] = bytesOf(opened[route]);
    }
    return measured;
  }

  toRecord(measured: Measurements) {
    return Object.fromEntries(Object.entries(measured).filter(([metric]) => !PageSizeGate.#route.test(metric)));
  }

  check(measured: Measurements, reference: GateReference): GateRow[] {
    const summary = Object.entries(this.toRecord(measured)).map(([metric, value]) =>
      metric.includes(" page files ")
        ? SizeLimit.row({ metric, value, unit: "count", slackOf: () => 1 }, reference)
        : this.#bytesRow(metric, value, reference),
    );
    return [...summary, ...(reference.base ? this.#apps.flatMap((app) => this.#grown(app, measured, reference)) : [])];
  }

  #grown(app: string, measured: Measurements, reference: GateReference): GateRow[] {
    const grown = Object.entries(measured)
      .filter(([metric]) => PageSizeGate.#route.test(metric) && metric.startsWith(`${app} `))
      .map(([metric, value]) => this.#bytesRow(metric, value, reference))
      .filter(({ value, limit }) => limit !== null && value > limit)
      .sort((a, b) => b.value - (b.baseline ?? 0) - (a.value - (a.baseline ?? 0)));
    const shown = grown.slice(0, PageSizeGate.#shown);
    const more = grown.length - shown.length;
    return shown.map((row, idx) => ({
      ...row,
      ...(more && idx === shown.length - 1 ? { note: `and ${more} more` } : {}),
    }));
  }

  //? A page the base does not have is held against the base's largest one.
  #bytesRow(metric: string, value: number, reference: GateReference): GateRow {
    const app = metric.slice(0, metric.indexOf(" "));
    const largest = `${app} page ${metric.endsWith(" opens") ? "opens" : "JS"} (most)`;
    const before = reference.base?.measured[largest];
    const grows = `${app} pages`;
    const size = { metric, value, unit: "bytes" as const, slackOf: SizeLimit.bytes, before, names: [grows] };
    return { ...SizeLimit.row(size, reference), grows };
  }
}
