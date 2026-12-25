import { FIELD_META, Float, ID, Int } from "akanjs/base";
import type { FieldObject, FieldProps } from "akanjs/constant";
import {
  baseDocumentColumns,
  type DocumentUpdate,
  type DocumentUpdateNode,
  type DocumentUpdateOperator,
  isDocumentUpdateNode,
} from "akanjs/document";
import { DocumentStoreError } from "../../documentStoreError";
import type { SqlDialect } from "./types";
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
    const jsonOps: { op: DocumentUpdateOperator; path: string; value: unknown }[] = [];
    for (const [path, raw] of Object.entries(update)) {
      if (raw === undefined) continue;
      const node: DocumentUpdateNode = isDocumentUpdateNode(raw) ? raw : { kind: "update", op: "set", value: raw };
      this.#assertPath(path);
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
      jsonOps.push({ op: node.op, path, value: node.value });
    }
    const assignments = [...baseAssignments];
    const params = [...baseParams];
    if (jsonOps.length) {
      const parents = jsonOps.flatMap(({ op, path }) =>
        UpdateCompiler.#adding.has(op) ? this.placeOf(path).parents : [],
      );
      const stored = this.dialect.docColumn();
      let acc = parents.length ? (this.dialect.openParents?.([...new Set(parents)]) ?? stored) : stored;
      for (const { op, path, value } of jsonOps) {
        const frag = this.dialect.applyUpdate(acc, op, path, value);
        acc = frag.sql;
        params.push(...frag.params);
      }
      assignments.push(`${this.dialect.docColumn()} = ${acc}`);
    }
    return { assignments, params, setOnInsert };
  }

  /** The paths above `path`, outermost first, and whether a list is declared at `path`. No write gets below one. */
  placeOf(path: string, act = "write") {
    const segments = path.split(".");
    const parents: string[] = [];
    let fields: FieldObject | undefined = this.fields;
    for (const segment of segments.slice(0, -1)) {
      const parent = [...parents.slice(-1), segment].join(".");
      const props: FieldProps | undefined = fields?.[segment]?.getProps();
      const holds = props && UpdateCompiler.#closedOf(props);
      if (holds)
        throw new DocumentStoreError(
          "invalidQuery",
          `Cannot ${act} "${path}": "${parent}" holds ${holds}, not an object`,
        );
      parents.push(parent);
      fields = props?.isClass && !props.isMap ? props.modelRef[FIELD_META] : undefined;
    }
    return { parents, isList: !!fields?.[segments.at(-1) ?? ""]?.getProps().isArray };
  }

  static #closedOf({ isArray, isMap, isClass, isScalar, modelRef }: FieldProps) {
    if (isArray) return "a list";
    if (isMap) return null;
    if (isClass) return isScalar ? null : "an id";
    return singleValueRefs.has(modelRef) ? "a single value" : null;
  }

  #assertPath(path: string) {
    const root = path.split(".")[0];
    if (baseDocumentColumns.has(root)) return;
    if (!this.fields[root]) throw new DocumentStoreError("invalidQuery", `Unknown document field path: ${path}`);
  }
}
