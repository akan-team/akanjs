import path from "node:path";
import type { BackgroundKind } from "akanjs/client";
import type { App } from "../command";
import { parseSource, ts } from "../util/typescript";

const kinds = { push: true, transfer: true } satisfies Record<BackgroundKind, true>;

const isKind = (name: string): name is BackgroundKind => Object.hasOwn(kinds, name);

/** An app's `background.ts`, read without evaluating it: the shell asks which handlers there are before it makes a page. */
export class BackgroundSource {
  static readonly fileName = "background.ts";

  readonly handlers: BackgroundKind[];

  private constructor(
    readonly filePath: string,
    source: string,
  ) {
    this.handlers = BackgroundSource.#handlersOf(source);
  }

  /** `null` for an app that does nothing in the background. */
  static async of(app: Pick<App, "cwdPath">): Promise<BackgroundSource | null> {
    const filePath = path.join(app.cwdPath, BackgroundSource.fileName);
    const file = Bun.file(filePath);
    return (await file.exists()) ? new BackgroundSource(filePath, await file.text()) : null;
  }

  static #handlersOf(source: string): BackgroundKind[] {
    const { statements } = parseSource(BackgroundSource.fileName, source);
    const exported = statements.find((statement) => ts.isExportAssignment(statement) && !statement.isExportEquals);
    const call = exported && ts.isExportAssignment(exported) ? exported.expression : undefined;
    const handlers = call && ts.isCallExpression(call) ? call.arguments[0] : undefined;
    if (!handlers || !ts.isObjectLiteralExpression(handlers))
      throw new Error(
        `${BackgroundSource.fileName} exports its handlers as \`export default background({ push: … })\`, with \`background\` from "akanjs/client".`,
      );
    return handlers.properties.map((property) => {
      const name = property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name));
      const kind = name ? (property.name as ts.Identifier | ts.StringLiteral).text : property.getText();
      if (!isKind(kind))
        throw new Error(
          `${BackgroundSource.fileName}: \`${kind}\` is no handler. The build reads their names as they are written: ${Object.keys(kinds).join(", ")}.`,
        );
      return kind;
    });
  }
}
