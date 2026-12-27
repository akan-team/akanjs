import path from "node:path";
import type { BackgroundKind } from "akanjs/client";
import type { App } from "../command";
import { parseSource, ts } from "../util/typescript";

const kinds = {
  push: true,
  transfer: true,
  positions: true,
  place: true,
  device: true,
  schedule: true,
} satisfies Record<BackgroundKind, true>;

const isKind = (name: string): name is BackgroundKind => Object.hasOwn(kinds, name);

/** Of one `schedule` handler, for the shell's clock: minutes. */
export interface BackgroundScheduleEntry {
  every: number;
  charging?: true;
}

/** `_akan/background.json`: what the shell reads before it makes a page. */
export interface BackgroundListed {
  handlers: BackgroundKind[];
  schedule?: Record<string, BackgroundScheduleEntry>;
}

/** An app's `background.ts`, read without evaluating it: the shell asks which handlers there are before it makes a page. */
export class BackgroundSource {
  static readonly fileName = "background.ts";
  static readonly #minutes: Record<string, number> = { m: 1, h: 60, d: 24 * 60 };
  /** Android runs nothing more often. */
  static readonly #leastMinutes = 15;

  readonly listed: BackgroundListed;

  private constructor(
    readonly filePath: string,
    source: string,
  ) {
    this.listed = BackgroundSource.#listedOf(source);
  }

  get handlers(): BackgroundKind[] {
    return this.listed.handlers;
  }

  /** `null` for an app that does nothing in the background. */
  static async of(app: Pick<App, "cwdPath">): Promise<BackgroundSource | null> {
    const filePath = path.join(app.cwdPath, BackgroundSource.fileName);
    const file = Bun.file(filePath);
    return (await file.exists()) ? new BackgroundSource(filePath, await file.text()) : null;
  }

  static #listedOf(source: string): BackgroundListed {
    const { statements } = parseSource(BackgroundSource.fileName, source);
    const exported = statements.find((statement) => ts.isExportAssignment(statement) && !statement.isExportEquals);
    const call = exported && ts.isExportAssignment(exported) ? exported.expression : undefined;
    const argument = call && ts.isCallExpression(call) ? call.arguments[0] : undefined;
    if (!argument || !ts.isObjectLiteralExpression(argument))
      throw new Error(
        `${BackgroundSource.fileName} exports its handlers as \`export default background({ push: … })\`, with \`background\` from "akanjs/client".`,
      );
    const handlers = argument.properties.map((property) => {
      const kind = BackgroundSource.#nameOf(property) ?? property.getText();
      if (!isKind(kind))
        throw new Error(
          `${BackgroundSource.fileName}: \`${kind}\` is no handler. The build reads their names as they are written: ${Object.keys(kinds).join(", ")}.`,
        );
      return kind;
    });
    const schedule = argument.properties.find((property) => BackgroundSource.#nameOf(property) === "schedule");
    return { handlers, ...(schedule ? { schedule: BackgroundSource.#scheduleOf(schedule) } : {}) };
  }

  static #nameOf({ name }: ts.ObjectLiteralElementLike) {
    return name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : undefined;
  }

  static #valueOf(object: ts.ObjectLiteralExpression, name: string) {
    const property = object.properties.find((each) => BackgroundSource.#nameOf(each) === name);
    return property && (ts.isPropertyAssignment(property) ? property.initializer : property);
  }

  static #scheduleOf(property: ts.ObjectLiteralElementLike): Record<string, BackgroundScheduleEntry> {
    const said = `${BackgroundSource.fileName}: \`schedule\` is written out, \`{ name: { every: "6h", run: … } }\`.`;
    if (!ts.isPropertyAssignment(property) || !ts.isObjectLiteralExpression(property.initializer))
      throw new Error(said);
    return Object.fromEntries(
      property.initializer.properties.map((each) => {
        const name = BackgroundSource.#nameOf(each);
        if (!name || !ts.isPropertyAssignment(each) || !ts.isObjectLiteralExpression(each.initializer))
          throw new Error(`${said} \`${each.getText()}\` is not.`);
        const charging = BackgroundSource.#valueOf(each.initializer, "charging");
        const isCharging = charging?.kind === ts.SyntaxKind.TrueKeyword;
        if (charging && !isCharging && charging.kind !== ts.SyntaxKind.FalseKeyword)
          throw new Error(`${BackgroundSource.fileName}: \`charging\` of \`${name}\` is written as true or false.`);
        const every = BackgroundSource.#minutesOf(name, BackgroundSource.#valueOf(each.initializer, "every"));
        return [name, { every, ...(isCharging ? { charging: true as const } : {}) }];
      }),
    );
  }

  static #minutesOf(name: string, every: ts.Node | undefined) {
    const [, count, unit = ""] = (every && ts.isStringLiteralLike(every) && /^(\d+)([mhd])$/.exec(every.text)) || [];
    const minutes = Number(count) * (BackgroundSource.#minutes[unit] ?? Number.NaN);
    if (!(minutes >= BackgroundSource.#leastMinutes))
      throw new Error(
        `${BackgroundSource.fileName}: \`every\` of \`${name}\` is written as "15m" or more, "6h", "1d". For an exact time use a local notification or a push.`,
      );
    return minutes;
  }
}
