import path from "node:path";
import {
  type AkanSpan,
  type ConstantClassFact,
  createAst,
  createFactReader,
  type FieldFact,
  type FileFacts,
} from "@akanjs/language";
import { capitalize } from "akanjs/common";
import { modulePathOf, moduleRoleOf, ownerOf } from "akanjs/common/moduleConvention.ts";
import { parseSource, ts } from "../util/typescript";

export interface StoredFieldChange {
  kind: "renamed" | "retyped" | "narrowed" | "required";
  /** The class that declares the field, without the `Input` or `Object` of a model's own. */
  holder: string;
  field: string;
  type: string;
  /**
   * The name before a rename, the type before a retype, the values an enum lost, and of a required field whether rows
   * may hold `null` in it.
   */
  was: string | null;
  file: string;
  line: number;
  /** Where rows hold it: `Task.address` for a scalar's field, the model alone for its own. */
  rows: string[];
}

interface StoredField extends FieldFact {
  cls: ConstantClassFact;
}

//? What a row holds, whatever class names it: a relation is its id and an enum its value.
type Storage =
  | { as: "text"; model?: string; values?: string[] }
  | { as: "object"; cls: ConstantClassFact }
  | { as: "value"; type: string }
  | { as: "unknown" };

interface NamedClass {
  name: string;
  file: string;
  owner: string;
  cls?: ConstantClassFact;
  values?: string[];
  partial?: boolean;
}

const factReader = createFactReader(ts, createAst(ts));
const textTypes = new Set(["String", "ID"]);
const valueTypes = new Set(["Boolean", "Date", "Int", "Float", "Any", "Binary", "Map"]);
const typeOf = ({ type, array }: FieldFact) => (array ? `[${type}]` : `${type}`);
const isSameType = (one: FieldFact, other: FieldFact) => !!one.type && typeOf(one) === typeOf(other);

/** The stored models of one side of a change, read from its constant files alone. */
export class StoredFields {
  readonly #texts: ReadonlyMap<string, string>;
  readonly #files = new Map<string, FileFacts>();
  readonly #named = new Map<string, NamedClass[]>();
  readonly #models = new Map<string, ConstantClassFact>();

  /** `twin` is the other side: what it read of a file with the same text is taken over. */
  constructor(texts: ReadonlyMap<string, string>, twin?: StoredFields) {
    this.#texts = texts;
    for (const [file, text] of texts) {
      if (moduleRoleOf(file) !== "constant") continue;
      const owner = ownerOf(file) ?? "";
      const facts =
        (twin && twin.#texts.get(file) === text && twin.#files.get(file)) ||
        factReader.read(parseSource(file, text), owner);
      this.#files.set(file, facts);
      const classes = [
        ...facts.constants.map((cls) => ({ name: cls.name, file, owner, cls })),
        ...facts.enums.map(({ name, values, partial }) => ({ name, file, owner, values, partial })),
      ];
      for (const entry of classes) this.#named.set(entry.name, [...(this.#named.get(entry.name) ?? []), entry]);
      const module = modulePathOf(file);
      const model = module?.kind === "database" && facts.constants.find(({ name }) => name === capitalize(module.name));
      if (model) this.#models.set(`${owner}\n${module.name}`, model);
    }
  }

  /** What an app whose code is in `owners`, its own folder first, does to rows an earlier release of it wrote. */
  static changesBetween(before: StoredFields, after: StoredFields, owners: string[]): StoredFieldChange[] {
    const changes = new Map<string, StoredFieldChange>();
    const names = new Set([...before.#models.keys()].map((key) => key.split("\n")[1] as string));
    for (const name of names) {
      const [was, now] = [before.modelNamed(name, owners), after.modelNamed(name, owners)];
      if (was && now && StoredFields.#isOneModel([before, was], [after, now], owners))
        new StoredFieldComparison(before, after, owners, changes).compare(was, now, was.name);
    }
    return [...changes.values()];
  }

  //? An app may keep a model of its own under the name of a library's, which shares no row with it unless it extends it.
  static #isOneModel(
    [before, was]: [StoredFields, ConstantClassFact],
    [after, now]: [StoredFields, ConstantClassFact],
    owners: string[],
  ) {
    return (
      after.fieldsOf(now, owners).files.has(was.span.fileName) ||
      before.fieldsOf(was, owners).files.has(now.span.fileName)
    );
  }

  modelNamed(name: string, owners: string[]) {
    const models = owners.flatMap((owner) => this.#models.get(`${owner}\n${name}`) ?? []);
    if (models.length < 2) return models[0] ?? null;
    const isExtended = ({ span }: ConstantClassFact) =>
      models.some((other) => other.span !== span && this.fieldsOf(other, owners).files.has(span.fileName));
    return models.find((model) => !isExtended(model)) ?? models[0];
  }

  /** `whole` is false when a part of the class cannot be read here, so an absent field proves nothing. */
  fieldsOf(cls: ConstantClassFact, owners: string[]) {
    const fields = new Map<string, StoredField>();
    const seen = new Set<ConstantClassFact>();
    let whole = true;
    const visit = (current: ConstantClassFact) => {
      if (seen.has(current)) return;
      seen.add(current);
      if (!current.derived) {
        if (current.partial) whole = false;
        for (const field of current.fields)
          if (!fields.has(field.name)) fields.set(field.name, { ...field, cls: current });
      }
      const above = current.parents.map((parent) => this.#classNamed(parent, current.span, owners, current)?.cls);
      const ofLibs = current.extendsLibs ? this.#libClassesOf(current, owners) : [];
      if (above.includes(undefined) || (current.extendsLibs && !ofLibs.length)) whole = false;
      for (const parent of [...above, ...ofLibs]) if (parent) visit(parent);
    };
    visit(cls);
    return { fields, whole, files: new Set([...seen].map(({ span }) => span.fileName)) };
  }

  storageOf({ type, span }: FieldFact, owners: string[]): Storage {
    if (!type) return { as: "unknown" };
    if (textTypes.has(type)) return { as: "text" };
    if (valueTypes.has(type)) return { as: "value", type };
    const found = this.#classNamed(type, span, owners);
    if (!found) return { as: "unknown" };
    if (!found.cls) {
      const { values, partial } = found;
      return values?.length ? { as: "text", values: partial ? undefined : values } : { as: "unknown" };
    }
    const module = modulePathOf(found.file);
    return found.cls.derived && module?.kind === "database"
      ? { as: "text", model: module.name }
      : { as: "object", cls: found.cls };
  }

  #libClassesOf({ name, span }: ConstantClassFact, owners: string[]) {
    const own = this.#files.get(span.fileName)?.owner;
    const classes = this.#named.get(name) ?? [];
    return owners
      .filter((owner) => owner !== own && owner.startsWith("libs/"))
      .flatMap((lib) => classes.flatMap(({ owner, cls }) => (cls && owner === lib ? [cls] : [])));
  }

  #classNamed(name: string, { fileName }: AkanSpan, owners: string[], self?: ConstantClassFact): NamedClass | null {
    const own = this.#files.get(fileName);
    const link = own?.imports.find((entry) => entry.name === name && entry.from.startsWith("."));
    const linked = link && `${path.posix.join(path.posix.dirname(fileName), link.from).replace(/\.ts$/, "")}.ts`;
    const classes = (this.#named.get(link?.imported ?? name) ?? []).filter(({ cls }) => !cls || cls !== self);
    const places = [own?.owner ?? "", ...owners];
    return (
      classes.find(({ file }) => file === linked) ??
      classes.find(({ file }) => file === fileName) ??
      places.flatMap((place) => classes.filter(({ owner }) => owner === place)).at(0) ??
      null
    );
  }
}

class StoredFieldComparison {
  readonly #seen = new Set<string>();

  constructor(
    readonly before: StoredFields,
    readonly after: StoredFields,
    readonly owners: string[],
    readonly changes: Map<string, StoredFieldChange>,
  ) {}

  compare(was: ConstantClassFact, now: ConstantClassFact, at: string) {
    const pair = `${was.name}\n${now.name}`;
    if (this.#seen.has(pair)) return;
    this.#seen.add(pair);
    const old = this.before.fieldsOf(was, this.owners);
    const next = this.after.fieldsOf(now, this.owners);
    for (const [name, field] of next.fields) {
      const previous = old.fields.get(name);
      if (previous) this.#compareField(previous, field, at);
    }
    if (!old.whole || !next.whole) return;
    const gone = [...old.fields.values()].filter(({ name }) => !next.fields.has(name));
    const added = [...next.fields.values()].filter(({ name }) => !old.fields.has(name));
    const renames = StoredFieldComparison.#renamesBetween(gone, added, old.fields, next.fields);
    for (const [to, from] of renames) this.#say("renamed", to, at, from.name);
    for (const field of added)
      if (!renames.has(field) && this.#needsValue(field)) this.#say("required", field, at, null);
  }

  //? A rename keeps the field's type, and its place in the class unless it is the only one of that type. A field that
  //? is only removed is not told of: nothing reads it, and most removals in real histories are meant.
  static #renamesBetween(
    gone: StoredField[],
    added: StoredField[],
    before: ReadonlyMap<string, StoredField>,
    after: ReadonlyMap<string, StoredField>,
  ) {
    const renames = new Map<StoredField, StoredField>();
    const wereAt = StoredFieldComparison.#runsOf(before, after);
    for (const [place, run] of StoredFieldComparison.#runsOf(after, before)) {
      const were = wereAt.get(place) ?? [];
      if (were.length === run.length && run.every((field, idx) => isSameType(field, were[idx] as StoredField)))
        for (const [idx, field] of run.entries()) renames.set(field, were[idx] as StoredField);
    }
    for (const field of gone) {
      const [to, ...others] = added.filter((entry) => isSameType(field, entry));
      const rivals = gone.filter((entry) => isSameType(field, entry));
      if (to && !others.length && rivals.length === 1) renames.set(to, field);
    }
    return renames;
  }

  /** The fields `other` has not, run by run, each run keyed by the shared field it follows. */
  static #runsOf(fields: ReadonlyMap<string, StoredField>, other: ReadonlyMap<string, StoredField>) {
    const runs = new Map<string, StoredField[]>();
    let place = "";
    for (const [name, field] of fields)
      if (other.has(name)) place = name;
      else runs.set(place, [...(runs.get(place) ?? []), field]);
    return runs;
  }

  #compareField(was: StoredField, now: StoredField, at: string) {
    const before = this.before.storageOf(was, this.owners);
    const after = this.after.storageOf(now, this.owners);
    if (was.array !== now.array || !this.#isReadAlike(before, after)) {
      this.#say("retyped", now, at, typeOf(was));
      return;
    }
    if (before.as === "object" && after.as === "object") this.compare(before.cls, after.cls, `${at}.${now.name}`);
    const lost = StoredFieldComparison.#lostValues(before, after);
    if (lost.length) this.#say("narrowed", now, at, lost.join(", "));
    if (was.optional && this.#needsValue(now)) this.#say("required", now, at, "optional");
  }

  static #lostValues(before: Storage, after: Storage) {
    if (before.as !== "text" || after.as !== "text" || !before.values || !after.values) return [];
    const { values } = after;
    return before.values.filter((value) => !values.includes(value));
  }

  #isReadAlike(before: Storage, after: Storage) {
    if (before.as === "unknown" || after.as === "unknown") return true;
    if (after.as === "value" && after.type === "Any") return true;
    if (before.as === "text" && after.as === "text")
      return (
        !before.model ||
        !after.model ||
        before.model === after.model ||
        !this.after.modelNamed(before.model, this.owners)
      );
    if (before.as === "value" && after.as === "value")
      return before.type === after.type || (before.type === "Int" && after.type === "Float");
    return before.as === after.as;
  }

  //? A list, a map and a scalar whose own fields all name a value read as empty ones, which is what they are.
  #needsValue(field: StoredField, seen = new Set<string>()): boolean {
    if (!field.required || field.array || field.type === "Map") return false;
    const storage = this.after.storageOf(field, this.owners);
    if (storage.as !== "object") return true;
    if (seen.has(storage.cls.name)) return false;
    seen.add(storage.cls.name);
    return [...this.after.fieldsOf(storage.cls, this.owners).fields.values()].some((own) =>
      this.#needsValue(own, seen),
    );
  }

  #say(kind: StoredFieldChange["kind"], { cls, name, span, ...field }: StoredField, at: string, was: string | null) {
    const key = `${kind}\n${span.fileName}\n${cls.name}\n${name}`;
    const known = this.changes.get(key);
    if (known) {
      if (!known.rows.includes(at)) known.rows.push(at);
      return;
    }
    this.changes.set(key, {
      kind,
      holder: cls.name.replace(/(?:Input|Object)$/, ""),
      field: name,
      type: typeOf({ name, span, ...field }),
      was,
      file: span.fileName,
      line: span.line + 1,
      rows: [at],
    });
  }
}
