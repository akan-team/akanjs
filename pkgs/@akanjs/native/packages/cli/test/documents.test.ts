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
      "incoming.documents[4].extensions are needed: image/* has none of its own",
      'incoming.documents[5].role must be "owner" or "viewer"',
    ]);
    expect(incomingConfigProblems({ documents: [image, { name: "PNG", mime: "image/png" }] })).toEqual([
      "incoming.documents[1]: .png is already image/*",
    ]);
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
    expect(entries.LSSupportsOpeningDocumentsInPlace).toBe(false);
    const mac = appleDocuments(documentTypes([pdf]), "com.acme.board", "macos");
    expect(Object.keys(mac)).toEqual(["CFBundleDocumentTypes"]);
    expect(appleDocuments([], "com.acme.board", "ios")).toEqual({});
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
