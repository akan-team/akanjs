import { compareImportNames } from "./importOrder";

export interface JsxElement {
  tag: string;
  attrs: JsxAttr[];
}
export type JsxAttr = string | { name: string; param: string; body: JsxElement };

//? A scaffold is written before `bun install`, when `bun fmt` cannot read the class order stylesheet and leaves a
//? file with classes as it is, so these break lines where `bun fmt` would.
export class FmtForm {
  static readonly lineWidth = 120;

  //? `bun fmt` counts a Hangul syllable as two columns, as Bun.stringWidth does.
  static fits(line: string) {
    return Bun.stringWidth(line) <= FmtForm.lineWidth;
  }

  static sorted(specifiers: string[]) {
    return specifiers.toSorted((a, b) => compareImportNames(a.replace(/^type /, ""), b.replace(/^type /, "")));
  }

  //? `bun fmt` never breaks an import of one specifier, however long.
  static importFrom(specifiers: string[], source: string, { typeOnly = false }: { typeOnly?: boolean } = {}) {
    const keyword = typeOnly ? "import type" : "import";
    const names = FmtForm.sorted(specifiers);
    const flat = `${keyword} { ${names.join(", ")} } from "${source}";`;
    if (names.length === 1 || FmtForm.fits(flat)) return flat;
    return `${keyword} {\n${names.map((name) => `  ${name},`).join("\n")}\n} from "${source}";`;
  }

  //? A multi-line argument comes indented as it reads hugged, relative to the indent the call starts at.
  static callArgs(indent: string, head: string, args: string[], tail = "") {
    const leading = args.slice(0, -1);
    const lastLines = (args.at(-1) ?? "").split("\n");
    const isHugged = !leading.some((arg) => arg.includes("\n"));
    if (isHugged && lastLines.length === 1) {
      const flat = `${indent}${head}(${args.join(", ")})${tail}`;
      if (FmtForm.fits(flat)) return flat;
    } else if (isHugged) {
      const opening = `${indent}${head}(${[...leading, lastLines[0]].join(", ")}`;
      const closing = `${lastLines.at(-1)})${tail}`;
      if (FmtForm.fits(opening) && FmtForm.fits(`${indent}${closing}`))
        return [
          opening,
          ...lastLines.slice(1, -1).map((line) => FmtForm.#indented(line, indent)),
          `${indent}${closing}`,
        ].join("\n");
    }
    const broken = args.map((arg) =>
      `${arg},`
        .split("\n")
        .map((line) => FmtForm.#indented(line, `${indent}  `))
        .join("\n"),
    );
    return `${indent}${head}(\n${broken.join("\n")}\n${indent})${tail}`;
  }

  //? `bun fmt` breaks after `=` only when the right side cannot break before the line ends.
  static assign(indent: string, target: string, head: string, args: string[], tail = "") {
    const call = FmtForm.callArgs(indent, `${target} = ${head}`, args, tail);
    if (!call.includes("\n") || (args.length > 0 && FmtForm.fits(`${indent}${target} = ${head}(`))) return call;
    return `${indent}${target} =\n${FmtForm.callArgs(`${indent}  `, head, args, tail)}`;
  }

  //? A broken type argument list takes no trailing comma.
  static typeArgs(indent: string, head: string, args: string[], tail = "") {
    const flat = `${indent}${head}<${args.join(", ")}>${tail}`;
    if (FmtForm.fits(flat)) return flat;
    return `${indent}${head}<\n${args.map((arg) => `${indent}  ${arg}`).join(",\n")}\n${indent}>${tail}`;
  }

  //? JSX text that does not fit ends its line with an explicit `{" "}`, since a line break there would drop the space.
  static jsxSpaced(indent: string, first: string, second: string) {
    const flat = `${indent}${first} ${second}`;
    if (FmtForm.fits(flat)) return flat;
    return `${indent}${first}{" "}\n${indent}${second}`;
  }

  static wrap(indent: string, open: string, child: string, close: string) {
    const flat = `${indent}${open}${child}${close}`;
    if (FmtForm.fits(flat)) return flat;
    return `${indent}${open}\n${indent}  ${child}\n${indent}${close}`;
  }

  static element(element: JsxElement, indent: string, { before = "", after = "" } = {}): string {
    const flat = `${indent}${before}${FmtForm.#flat(element)}${after}`;
    if (FmtForm.fits(flat)) return flat;
    const attrs = element.attrs.map((attr) => FmtForm.#attr(attr, `${indent}  `));
    return `${indent}${before}<${element.tag}\n${attrs.join("\n")}\n${indent}/>${after}`;
  }

  static openingTag(element: JsxElement, indent: string) {
    const flat = `${indent}<${element.tag} ${element.attrs.map((attr) => FmtForm.#flatAttr(attr)).join(" ")}>`;
    if (FmtForm.fits(flat)) return flat;
    const attrs = element.attrs.map((attr) => FmtForm.#attr(attr, `${indent}  `));
    return `${indent}<${element.tag}\n${attrs.join("\n")}\n${indent}>`;
  }

  static returnElement(element: JsxElement, indent: string) {
    const flat = `${indent}return ${FmtForm.#flat(element)};`;
    if (FmtForm.fits(flat)) return flat;
    return `${indent}return (\n${FmtForm.element(element, `${indent}  `)}\n${indent});`;
  }

  //? A dictionary takes one text for each language it declares; one without a translation here shows the English.
  static texts(languages: readonly string[], en: string, ko: string) {
    return languages.map((language) => (/^ko\b/.test(language) ? ko : en));
  }

  static list(texts: readonly string[]) {
    return `[${texts.map((text) => JSON.stringify(text)).join(", ")}]`;
  }

  static dictionaryOf(label: readonly string[], desc: readonly string[]) {
    const body = `t(${FmtForm.list(label)}).desc(${FmtForm.list(desc)})`;
    if (FmtForm.fits(`  .of((t) => ${body})`)) return `  .of((t) => ${body})`;
    if (FmtForm.fits(`    ${body},`)) return `  .of((t) =>\n    ${body},\n  )`;
    const descLines = desc.map((text) => `      ${JSON.stringify(text)},`).join("\n");
    if (FmtForm.fits(`    t(${FmtForm.list(label)}).desc([`))
      return `  .of((t) =>\n    t(${FmtForm.list(label)}).desc([\n${descLines}\n    ]),\n  )`;
    const labelLines = label.map((text) => `      ${JSON.stringify(text)},`).join("\n");
    return `  .of((t) =>\n    t([\n${labelLines}\n    ]).desc([\n${descLines}\n    ]),\n  )`;
  }

  //? `bun fmt` breaks a chain of three calls at each call, whatever its width.
  static dictionarySlice(key: string, label: readonly string[], desc: readonly string[]) {
    const named = `    ${key}: fn(${FmtForm.list(label)})`;
    const described = `      .desc(${FmtForm.list(desc)})`;
    return [
      FmtForm.fits(named) ? named : `    ${key}: fn([\n${FmtForm.#lines(label, "      ")}\n    ])`,
      FmtForm.fits(described) ? described : `      .desc([\n${FmtForm.#lines(desc, "        ")}\n      ])`,
      "      .arg((t) => ({})),",
    ].join("\n");
  }

  static #lines(texts: readonly string[], indent: string) {
    return texts.map((text) => `${indent}${JSON.stringify(text)},`).join("\n");
  }

  static #indented(line: string, indent: string) {
    return line ? `${indent}${line}` : line;
  }

  static #flat({ tag, attrs }: JsxElement): string {
    return `<${[tag, ...attrs.map((attr) => FmtForm.#flatAttr(attr))].join(" ")} />`;
  }

  static #flatAttr(attr: JsxAttr): string {
    return typeof attr === "string" ? attr : `${attr.name}={(${attr.param}) => ${FmtForm.#flat(attr.body)}}`;
  }

  static #attr(attr: JsxAttr, indent: string): string {
    const flat = `${indent}${FmtForm.#flatAttr(attr)}`;
    if (typeof attr === "string" || FmtForm.fits(flat)) return flat;
    return `${indent}${attr.name}={(${attr.param}) => (\n${FmtForm.element(attr.body, `${indent}  `)}\n${indent})}`;
  }
}
