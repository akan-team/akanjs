import { FIELD_META, Float, ID, Int } from "akanjs/base";
import type { FieldObject, FieldProps } from "akanjs/constant";
import {
  baseDocumentColumns,
  type DocumentUpdate,
  type DocumentUpdateNode,
  type DocumentUpdateOperator,
  isDocumentUpdateNode,
} from "akanjs/document";
import { ModelPath, type ModelPathRef } from "../../../document/modelPath";
import { DocumentStoreError } from "../../documentStoreError";
import type { DocumentChange, SqlDialect, SqlFrag } from "./types";
import { encodeSqlValue, quoteIdent } from "./values";

const singleValueRefs = new Set<unknown>([String, ID, Int, Float, Boolean, Date]);

export class UpdateCompiler {
  static readonly #adding = new Set<DocumentUpdateOperator>(["set", "inc", "mul", "min", "max", "push", "addToSet"]);

  constructor(
    private readonly fields: FieldObject,
    private readonly dialect: SqlDialect,
  ) {}

  compile(update: DocumentUpdate): { assignments: string[]; params: unknown[]; setOnInsert: Record<string, unknown> } {
    const baseAssignments: string[] = [];
    const baseParams: unknown[] = [];
    const setOnInsert: Record<string, unknown> = {};
    const jsonOps: (DocumentChange & { path: string })[] = [];
    for (const [path, raw] of Object.entries(update)) {
      if (raw === undefined) continue;
      const node: DocumentUpdateNode = isDocumentUpdateNode(raw) ? raw : { kind: "update", op: "set", value: raw };
      const at = this.pathOf(path);
      if (node.op === "setOnInsert") {
        this.placeOf(path);
        setOnInsert[path] = node.value;
        continue;
      }
      if (baseDocumentColumns.has(path)) {
        if (node.op === "set") {
          baseAssignments.push(`${quoteIdent(path)} = ?`);
          baseParams.push(encodeSqlValue(node.value));
        } else if (node.op === "unset") {
          baseAssignments.push(`${quoteIdent(path)} = NULL`);
        } else {
          throw new DocumentStoreError(
            "invalidQuery",
            `Unsupported update operator '${node.op}' on base column: ${path}`,
          );
        }
        continue;
      }
      jsonOps.push({ op: node.op, path, at, value: node.value, isList: ModelPath.isList(this.fields, path) });
    }
    const assignments = [...baseAssignments];
    const params = [...baseParams];
    if (jsonOps.length) {
      const parents = jsonOps.flatMap(({ op, path }) =>
        UpdateCompiler.#adding.has(op) ? this.placeOf(path).parents : [],
      );
      const stored = this.dialect.docColumn();
      const opened = [...new Map(parents.map((parent) => [JSON.stringify(parent), parent])).values()];
      const start = opened.length ? (this.dialect.openParents?.(opened) ?? stored) : stored;
      const written =
        this.dialect.applyUpdates?.(start, jsonOps) ??
        jsonOps.reduce<SqlFrag>(
          (acc, { op, at, value, isList }) => {
            const next = this.dialect.applyUpdate(acc.sql, op, at, value, isList);
            return { sql: next.sql, params: [...acc.params, ...next.params] };
          },
          { sql: start, params: [] },
        );
      params.push(...written.params);
      assignments.push(`${this.dialect.docColumn()} = ${written.sql}`);
    }
    return { assignments, params, setOnInsert };
  }

  /** The paths above `path`, outermost first, and whether a list is declared at `path`. No write gets below one. */
  placeOf(path: string, act = "write") {
    const at = this.pathOf(path);
    const names = ModelPath.namesOf(at);
    const parents: ModelPathRef[] = [];
    let fields: FieldObject | undefined = this.fields;
    for (const [idx, segment] of names.slice(0, -1).entries()) {
      const above = names.slice(0, idx + 1);
      const parent = above.join(".");
      const props: FieldProps | undefined = fields?.[segment]?.getProps();
      const holds = props && UpdateCompiler.#closedOf(props);
      if (holds)
        throw new DocumentStoreError(
          "invalidQuery",
          `Cannot ${act} "${path}": "${parent}" holds ${holds}, not an object`,
        );
      parents.push(typeof at === "string" ? parent : above);
      fields = props?.isClass && !props.isMap ? props.modelRef[FIELD_META] : undefined;
    }
    return { parents, isList: !!fields?.[names.at(-1) ?? ""]?.getProps().isArray };
  }

  static #closedOf({ isArray, isMap, isClass, isScalar, modelRef }: FieldProps) {
    if (isArray) return "a list";
    if (isMap) return null;
    if (isClass) return isScalar ? null : "an id";
    return singleValueRefs.has(modelRef) ? "a single value" : null;
  }

  pathOf(path: string): ModelPathRef {
    const root = path.split(".")[0];
    if (baseDocumentColumns.has(root)) return path;
    if (!this.fields[root]) throw new DocumentStoreError("invalidQuery", `Unknown document field path: ${path}`);
    const { at, problem } = ModelPath.read(this.fields, path);
    if (problem) throw new DocumentStoreError("invalidQuery", problem);
    //? No write reaches an element by its place: SQLite takes the number for a name, which a list does not have.
    return typeof at === "string" ? at : ModelPath.namesOf(at);
  }
}
