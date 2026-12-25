import { describe, expect, test } from "bun:test";
import type { IncomingDocumentConfig } from "../src/config.ts";
import { appleDocuments, documentTypes } from "../src/lib/documents.ts";
import { androidIncoming, incomingConfigProblems } from "../src/lib/incoming.ts";
import { parseXml } from "../src/lib/xml.ts";

const board: IncomingDocumentConfig = {
  name: "Board",
  mime: "application/vnd.acme.board",
  extensions: ["board"],
  role: "owner",
};
const pdf: IncomingDocumentConfig = { name: "PDF", mime: "application/pdf" };
const image: IncomingDocumentConfig = { name: "Image", mime: "image/*" };
const kml: IncomingDocumentConfig = {
  name: "Map",
  mime: "application/vnd.google-earth.kml+xml",
  extensions: ["kml"],
};

describe("incoming.documents", () => {
  test("a type has a name, a MIME type and the endings of its files", () => {
    expect(incomingConfigProblems({ documents: [board, pdf, image, kml] })).toEqual([]);
    expect(incomingConfigProblems({ documents: [] })).toEqual(["incoming.documents must be a list of file types"]);
    expect(
      incomingConfigProblems({
        documents: [
          { name: "", mime: "application/pdf" },
          { name: "Any", mime: "*/*" },
          { name: "Board", mime: "application/vnd.acme.board" },
          { name: "Board", mime: "application/vnd.acme.board", extensions: [".Board"] },
          { name: "Images", mime: "image/*", role: "owner" },
          { name: "PDF", mime: "application/pdf", role: "editor" },
        ],
      } as never),
    ).toEqual([
      'incoming.documents[0].name must be what a person calls such a file, e.g. "Board"',
      'incoming.documents[1].mime: "*/*" is not a lower case MIME type such as "application/pdf"',
      "incoming.documents[2].extensions are needed: application/vnd.acme.board has none of its own",
      'incoming.documents[3].extensions: ".Board" must be lower case and without its dot',
      "incoming.documents[4]: an app owns one type, not the family image/*",
      'incoming.documents[5].role must be "owner" or "viewer"',
    ]);
    expect(
      incomingConfigProblems({
        documents: [
          { ...board, uti: "public.board" },
          { ...pdf, uti: "a_b.c" },
        ],
      }),
    ).toEqual([
      'incoming.documents[0].uti: "public.board" is not an identifier such as "com.example.board"',
      'incoming.documents[1].uti: "a_b.c" is not an identifier such as "com.example.board"',
    ]);
    expect(incomingConfigProblems({ documents: [image, { name: "PNG", mime: "image/png" }] })).toEqual([
      "incoming.documents[1]: .png is already image/*",
    ]);
  });

  test("a type or an ending the systems know by another name is refused with the right one", () => {
    const problems = (type: Partial<IncomingDocumentConfig>) =>
      incomingConfigProblems({ documents: [{ name: "File", mime: "application/pdf", ...type }] });
    const at = "incoming.documents[0]";
    expect(problems({ mime: "image/jpg", extensions: ["jpg"] })).toEqual([
      `${at}.extensions: .jpg is image/jpeg. Write mime "image/jpeg" for it, in an entry of its own if this one has other endings`,
    ]);
    expect(problems({ mime: "text/x-markdown", extensions: ["md", "mdown"] })).toEqual([
      `${at}.extensions: .md is text/markdown. Write mime "text/markdown" for it, in an entry of its own if this one has other endings`,
    ]);
    expect(problems({ mime: "application/json", role: "owner" })).toEqual([
      `${at}.mime: other apps make application/json too. An app owns a type of its own, such as "application/vnd.example.board"`,
    ]);
    expect(problems({ mime: "application/vnd.acme.board", extensions: ["board", "json"], role: "owner" })).toEqual([
      `${at}.extensions: .json is application/json, which other apps make too. Write role "viewer" and mime "application/json" to open it`,
    ]);
    expect(problems({ mime: "application/*" })).toEqual([
      `${at}.mime: iPhone and Mac know no family application/*. Write each of its types as an entry of its own`,
    ]);
    expect(problems({ mime: "application/*", uti: "public.archive" })).toEqual([]);
    expect(problems({ mime: "image/*", extensions: ["jpg", "raw"] })).toEqual([]);
    expect(problems({ mime: "text/plain", extensions: ["txt", "trace"] })).toEqual([]);
  });

  test("a type everybody knows brings its endings along, a family those of its types", () => {
    const [, known, family] = documentTypes([board, pdf, image]);
    expect(known).toEqual({ name: "PDF", mime: "application/pdf", extensions: ["pdf"], own: false });
    expect(family?.extensions).toEqual(expect.arrayContaining(["png", "jpg", "jpeg", "heic"]));
  });

  test("Apple: the app declares its own type, imports one the system has no name for, and names the rest", () => {
    const entries = appleDocuments(documentTypes([board, pdf, image, kml]), "com.acme.board", "ios");
    expect(entries.CFBundleDocumentTypes).toEqual([
      {
        CFBundleTypeName: "Board",
        CFBundleTypeRole: "Viewer",
        LSHandlerRank: "Owner",
        LSItemContentTypes: ["com.acme.board.board"],
      },
      {
        CFBundleTypeName: "PDF",
        CFBundleTypeRole: "Viewer",
        LSHandlerRank: "Alternate",
        LSItemContentTypes: ["com.adobe.pdf"],
      },
      {
        CFBundleTypeName: "Image",
        CFBundleTypeRole: "Viewer",
        LSHandlerRank: "Alternate",
        LSItemContentTypes: ["public.image"],
      },
      {
        CFBundleTypeName: "Map",
        CFBundleTypeRole: "Viewer",
        LSHandlerRank: "Alternate",
        LSItemContentTypes: ["com.acme.board.kml"],
      },
    ]);
    expect(entries.UTExportedTypeDeclarations).toEqual([
      {
        UTTypeIdentifier: "com.acme.board.board",
        UTTypeDescription: "Board",
        UTTypeConformsTo: ["public.data", "public.content"],
        UTTypeTagSpecification: {
          "public.filename-extension": ["board"],
          "public.mime-type": ["application/vnd.acme.board"],
        },
      },
    ]);
    expect(entries.UTImportedTypeDeclarations).toMatchObject([{ UTTypeIdentifier: "com.acme.board.kml" }]);
    expect(entries.LSSupportsOpeningDocumentsInPlace).toBe(true);
    expect(entries.UTImportedTypeDeclarations).toHaveLength(1);
    const mac = appleDocuments(documentTypes([pdf]), "com.acme.board", "macos");
    expect(Object.keys(mac)).toEqual(["CFBundleDocumentTypes"]);
    expect(appleDocuments([], "com.acme.board", "ios")).toEqual({});
  });

  test("Apple: another app's type keeps that app's identifier, and an ending of its own joins a known type", () => {
    const entries = appleDocuments(
      documentTypes([
        { ...kml, uti: "com.google.earth.kml" },
        { name: "Log", mime: "text/plain", extensions: ["txt", "trace"] },
        { name: "Script", mime: "text/x-shellscript", extensions: ["sh"], uti: "public.shell-script" },
      ]),
      "com.acme.board",
      "macos",
    );
    expect(entries.CFBundleDocumentTypes).toMatchObject([
      { LSItemContentTypes: ["com.google.earth.kml"] },
      { LSItemContentTypes: ["public.plain-text", "com.acme.board.trace"] },
      { LSItemContentTypes: ["public.shell-script"] },
    ]);
    expect(entries.UTImportedTypeDeclarations).toMatchObject([
      { UTTypeIdentifier: "com.google.earth.kml" },
      {
        UTTypeIdentifier: "com.acme.board.trace",
        UTTypeConformsTo: ["public.plain-text"],
        UTTypeTagSpecification: { "public.filename-extension": ["trace"] },
      },
    ]);
  });

  const filters = (activity: string[]) =>
    activity.map((filter) =>
      Object.fromEntries(
        ["action", "category", "data"].map((tag) => [
          tag,
          parseXml(filter)
            .children.filter(({ name }) => name === tag)
            .map(({ attrs }) =>
              Object.fromEntries(attrs.map(([name, value]) => [name.replace("android:", ""), value])),
            ),
        ]),
      ),
    );

  test("Android: a filter by type, one by ending for what a provider cannot name, and the rules the plugin reads", () => {
    const { activity, application } = androidIncoming({ documents: [board, pdf] });
    const [byType, byEnding, ...more] = filters(activity);
    expect(more).toEqual([]);
    expect(byType).toEqual({
      action: [{ name: "android.intent.action.VIEW" }],
      category: [{ name: "android.intent.category.DEFAULT" }],
      data: [{ scheme: "content" }, { mimeType: "application/vnd.acme.board" }, { mimeType: "application/pdf" }],
    });
    expect(byEnding?.data).toEqual([
      { scheme: "content", host: "*", mimeType: "*/*" },
      { pathPattern: ".*\\\\.board" },
      { pathPattern: ".*\\\\..*\\\\.board" },
      { pathPattern: ".*\\\\..*\\\\..*\\\\.board" },
      { pathPattern: ".*\\\\..*\\\\..*\\\\..*\\\\.board" },
    ]);
    const value = /android:value="([^"]*)"/.exec(application.join())?.[1]?.replaceAll("&quot;", '"') ?? "";
    expect(JSON.parse(value)).toEqual([
      { mime: "application/vnd.acme.board", extensions: ["board"] },
      { mime: "application/pdf", extensions: ["pdf"] },
    ]);
    expect(androidIncoming({ documents: [pdf] }).activity).toHaveLength(1);
  });
});
