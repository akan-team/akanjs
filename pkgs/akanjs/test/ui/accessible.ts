const roleByTag: { [tag: string]: string | ((el: Element) => string | null) } = {
  a: (el) => (el.hasAttribute("href") ? "link" : null),
  article: "article",
  aside: "complementary",
  button: "button",
  details: "group",
  dialog: "dialog",
  fieldset: "group",
  figure: "figure",
  footer: "contentinfo",
  form: "form",
  h1: "heading",
  h2: "heading",
  h3: "heading",
  h4: "heading",
  h5: "heading",
  h6: "heading",
  header: "banner",
  hr: "separator",
  img: (el) => (el.getAttribute("alt") === "" ? null : "img"),
  input: (el) => {
    const type = (el.getAttribute("type") ?? "text").toLowerCase();
    if (type === "hidden") return null;
    return roleByInputType[type] ?? (el.hasAttribute("list") ? "combobox" : "textbox");
  },
  li: "listitem",
  main: "main",
  meter: "meter",
  nav: "navigation",
  ol: "list",
  option: "option",
  output: "status",
  progress: "progressbar",
  section: (el) => (labelOf(el) ? "region" : null),
  select: (el) => (el.hasAttribute("multiple") ? "listbox" : "combobox"),
  table: "table",
  tbody: "rowgroup",
  td: "cell",
  textarea: "textbox",
  th: "columnheader",
  thead: "rowgroup",
  tr: "row",
  ul: "list",
};
//? A password field has no role of its own in ARIA; `textbox` is what Playwright and the browsers' own trees call it.
const roleByInputType: { [type: string]: string } = {
  button: "button",
  checkbox: "checkbox",
  file: "button",
  image: "button",
  number: "spinbutton",
  radio: "radio",
  range: "slider",
  reset: "button",
  search: "searchbox",
  submit: "button",
};
const buttonInputTypes = new Set(["button", "reset", "submit"]);

const flat = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

const isSkipped = (el: Element) => {
  const { display, visibility } = (el as HTMLElement).style ?? {};
  if (display === "none" || visibility === "hidden") return true;
  return el.matches("[hidden], [inert], [aria-hidden='true'], dialog:not([open]), script, style, template");
};

export const isShown = (el: Element) => {
  for (let at: Element | null = el; at; at = at.parentElement) if (isSkipped(at)) return false;
  return true;
};

export const roleOf = (el: Element): string | null => {
  const named = el.getAttribute("role")?.trim().split(/\s+/)[0];
  if (named) return named === "none" || named === "presentation" ? null : named;
  const role = roleByTag[el.localName];
  return typeof role === "function" ? role(el) : (role ?? null);
};

/** What a person reads in `el`, and what a screen reader is given in the place of a picture. */
export const textOf = (el: Element): string => {
  const read = (node: Node): string => {
    if (node.nodeType === 3) return node.textContent ?? "";
    if (node.nodeType !== 1 || isSkipped(node as Element)) return "";
    const said = (node as Element).getAttribute("aria-label") ?? (node as Element).getAttribute("alt");
    return said ? ` ${said} ` : ` ${[...node.childNodes].map(read).join("")} `;
  };
  return flat([...el.childNodes].map(read).join(""));
};

const labelOf = (el: Element) => {
  const ids = flat(el.getAttribute("aria-labelledby")).split(" ").filter(Boolean);
  const labelled = ids.map((id) => {
    const label = el.ownerDocument.getElementById(id);
    return label ? flat(label.getAttribute("aria-label")) || textOf(label) : "";
  });
  return flat(labelled.join(" ")) || flat(el.getAttribute("aria-label"));
};

const isField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
  ["input", "textarea", "select"].includes(el.localName);

/** The accessible name, by the steps of its computation that a page's own markup reaches. */
export const nameOf = (el: Element): string => {
  const label = labelOf(el);
  if (label) return label;
  if (isField(el)) {
    if (buttonInputTypes.has(el.type)) return flat(el.value) || flat(el.title);
    const labels = [...(el.labels ?? [])].map(textOf).join(" ");
    return flat(labels) || flat(el.getAttribute("placeholder")) || flat(el.title);
  }
  return flat(el.getAttribute("alt")) || textOf(el) || flat(el.getAttribute("title"));
};

export const matches = (text: string, wanted: string | RegExp) =>
  typeof wanted === "string" ? text === flat(wanted) : wanted.test(text);
