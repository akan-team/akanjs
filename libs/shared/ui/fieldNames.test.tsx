import { beforeAll, expect, mock, test } from "bun:test";
import { Err } from "akanjs/common";
import { configureTestEnv } from "akanjs/test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const l = Object.assign((key: string) => key, {
  _: (key: string) => key,
  trans: ({ en }: { en: string }) => en,
});
const slice = { refName: "file" } as never;
const none = () => undefined;
const toolChain: unknown = new Proxy(none, { get: () => toolChain, apply: () => toolChain });

let Field: typeof import("./Field").Field;
let Editor: typeof import("./Editor/Lexical/Editor").default;

beforeAll(async () => {
  configureTestEnv();
  const usePage = () => ({ l, lang: "en", path: "/" });
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage, msg: {}, fetch: {} } as never);
  const client = { usePage, cnst: {}, fetch: {}, msg: {}, st: toolChain, Err };
  mock.module("@libs/shared/client", () => client);
  mock.module("@libs/util/client", () => client);
  ({ Field } = await import("./Field"));
  ({ default: Editor } = await import("./Editor/Lexical/Editor"));
});

const attrOf = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const tagWith = (html: string, attr: string) => {
  const tag = [...html.matchAll(/<[a-z]+\s[^>]*>/g)].map(([found]) => found).find((found) => found.includes(attr));
  if (!tag) throw new Error(`nothing with ${attr} in ${html}`);
  return tag;
};
const nameOf = (html: string, tag: string) => {
  const id = attrOf(tag, "aria-labelledby");
  return id ? new RegExp(`<span id="${id}">([^<]*)</span>`).exec(html)?.[1] : attrOf(tag, "aria-label");
};
const nameIn = (node: ReactNode, attr: string) => {
  const html = renderToStaticMarkup(node);
  return nameOf(html, tagWith(html, attr));
};

test("a field with buttons or a map in it is a group named by its label", () => {
  for (const node of [
    <Field.Img key="img" label="photo" slice={slice} value={null} onChange={none} />,
    <Field.Imgs key="imgs" label="photo" slice={slice} value={[]} onChange={none} />,
    <Field.File key="file" label="photo" slice={slice} value={null} onChange={none} />,
    <Field.Files key="files" label="photo" slice={slice} value={[]} onChange={none} />,
    <Field.Coordinate key="coordinate" label="photo" coordinate={null} onChange={none} />,
  ])
    expect(nameIn(node, 'role="group"')).toBe("Photo");
});

test("a field holding a file whose upload failed says so, and offers to take it out", () => {
  const file = { id: "f1", filename: "a.png", url: "", status: "failed", size: 1, imageSize: [0, 0] } as never;
  for (const node of [
    <Field.Img key="img" label="photo" slice={slice} value={file} onChange={none} />,
    <Field.Img key="inline" layout="inline" label="photo" slice={slice} value={file} onChange={none} />,
    <Field.Imgs key="imgs" label="photo" slice={slice} value={[file]} onChange={none} />,
    <Field.File key="file" label="photo" slice={slice} value={file} onChange={none} />,
    <Field.Files key="files" label="photo" slice={slice} value={[file]} onChange={none} />,
  ]) {
    const html = renderToStaticMarkup(node);
    expect(html).toMatch(/util\.upload(Status)?Failed/);
    expect(html).toContain("a.png");
    expect(tagWith(html, 'aria-label="base.remove"')).toStartWith("<button");
  }
});

test("a picture of a gallery that failed names no way to choose it again, since a pick there adds another", () => {
  const file = { id: "f1", filename: "a.png", url: "", status: "failed", size: 1, imageSize: [0, 0] } as never;
  const html = renderToStaticMarkup(<Field.Imgs label="photo" slice={slice} value={[file]} onChange={none} />);
  expect(html).not.toContain("util.uploadFailed");
  expect(tagWith(html, 'aria-label="util.uploadStatusFailed"')).toContain('disabled=""');
});

test("a field with a picture on its way is marked busy, in a row too", () => {
  const file = { id: "f1", filename: "a.png", url: "", status: "uploading", size: 1, imageSize: [0, 0] } as never;
  for (const layout of ["stack", "inline"] as const) {
    const html = renderToStaticMarkup(
      <Field.Img layout={layout} label="photo" slice={slice} value={file} onChange={none} />,
    );
    expect(tagWith(html, 'aria-busy="true"')).toStartWith("<button");
  }
});

test("the address box is named by its label, and says that it opens a dialog", () => {
  const html = renderToStaticMarkup(
    <Field.Postcode label="home" desc="Where to send it" kakaoKey="" address="1 Main St" onChange={none} />,
  );
  const box = tagWith(html, 'aria-haspopup="dialog"');
  expect(nameOf(html, box)).toBe("Home");
  expect(box).toContain("readOnly");
  expect(html).toContain(`<span id="${attrOf(box, "aria-describedby")}" hidden="">Where to send it</span>`);
});

test("the editor's text box is named by the field around it, or by a name of its own", () => {
  const inField = (
    <Field.Shell label="content">
      <Editor value={undefined} onChange={none} />
    </Field.Shell>
  );
  expect(nameIn(inField, 'role="textbox"')).toBe("Content");
  expect(nameIn(<Editor aria-label="Message" value={undefined} onChange={none} />, 'role="textbox"')).toBe("Message");
});
