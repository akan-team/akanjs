import { type FileType, isUsual, usualExtensions } from "../../../core/src/fileTypes.ts";
import type { IncomingDocumentConfig } from "../config.ts";
import type { PlistValue } from "./plist.ts";
import { appleType, knowsAppleType } from "./uti.ts";
import { escapeXml } from "./xml.ts";

const TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/([a-z0-9][a-z0-9!#$&^_.+-]*|\*)$/;
const EXTENSION = /^[a-z0-9][a-z0-9_-]{0,15}$/;

export function documentProblems(documents: unknown): string[] {
  if (documents === undefined) return [];
  if (!Array.isArray(documents) || !documents.length) return ["incoming.documents must be a list of file types"];
  const seen = new Map<string, string>();
  return documents.flatMap((entry: Partial<IncomingDocumentConfig> | null, i) => {
    const at = `incoming.documents[${i}]`;
    if (!entry || typeof entry !== "object") return [`${at} must be an object`];
    const { name, mime, extensions, role } = entry;
    const problems: string[] = [];
    if (typeof name !== "string" || !name.trim() || /[\r\n]/.test(name))
      problems.push(`${at}.name must be what a person calls such a file, e.g. "Board"`);
    if (typeof mime !== "string" || !TYPE.test(mime))
      return [
        ...problems,
        `${at}.mime: ${JSON.stringify(mime)} is not a lower case MIME type such as "application/pdf"`,
      ];
    if (extensions !== undefined && !Array.isArray(extensions)) return [...problems, `${at}.extensions must be a list`];
    for (const extension of extensions ?? [])
      if (typeof extension !== "string" || !EXTENSION.test(extension))
        problems.push(`${at}.extensions: ${JSON.stringify(extension)} must be lower case and without its dot`);
    if (role !== undefined && role !== "owner" && role !== "viewer")
      problems.push(`${at}.role must be "owner" or "viewer"`);
    if (role === "owner" && mime.endsWith("/*")) problems.push(`${at}: an app owns one type, not the family ${mime}`);
    if (role === "owner" ? !extensions?.length : !(extensions?.length || usualExtensions(mime).length))
      problems.push(`${at}.extensions are needed: ${mime} has none of its own`);
    if (problems.length) return problems;
    for (const extension of documentTypes([entry as IncomingDocumentConfig])[0]?.extensions ?? []) {
      const other = seen.get(extension);
      if (other) problems.push(`${at}: .${extension} is already ${other}`);
      seen.set(extension, mime);
    }
    return problems;
  });
}

export const documentTypes = (documents: readonly IncomingDocumentConfig[] = []): FileType[] =>
  documents.map(({ name, mime, extensions, role }) => ({
    name: name.trim(),
    mime,
    extensions: extensions?.length ? [...new Set(extensions)] : usualExtensions(mime),
    own: role === "owner",
  }));

/** What an Info.plist says of the files the app opens. */
export function appleDocuments(
  types: readonly FileType[],
  appId: string,
  os: "ios" | "macos",
): Record<string, PlistValue> {
  if (!types.length) return {};
  const isApples = (type: FileType) => isUsual(type) && knowsAppleType(type.mime);
  const identifier = (type: FileType) =>
    isApples(type) ? appleType(type.mime) : `${appId}.${type.extensions[0] ?? "document"}`;
  const declaration = (type: FileType): PlistValue => ({
    UTTypeIdentifier: identifier(type),
    UTTypeDescription: type.name,
    UTTypeConformsTo: ["public.data", "public.content"],
    UTTypeTagSpecification: { "public.filename-extension": type.extensions, "public.mime-type": [type.mime] },
  });
  const exported = types.filter(({ own }) => own);
  const imported = types.filter((type) => !type.own && !isApples(type));
  return {
    CFBundleDocumentTypes: types.map((type) => ({
      CFBundleTypeName: type.name,
      CFBundleTypeRole: "Viewer",
      LSHandlerRank: type.own ? "Owner" : "Alternate",
      LSItemContentTypes: [identifier(type)],
    })),
    ...(exported.length ? { UTExportedTypeDeclarations: exported.map(declaration) } : {}),
    ...(imported.length ? { UTImportedTypeDeclarations: imported.map(declaration) } : {}),
    //? false: iOS hands over a copy. The App Store refuses an app with document types that does not say.
    ...(os === "ios"
      ? {
          LSSupportsOpeningDocumentsInPlace: false,
          AkanNativeFileTypes: types.map(({ mime, extensions }) => ({ mime, extensions })),
        }
      : {}),
  };
}

//? A provider that does not know a type reports any other for it, so its files are found by the ending of their address.
//? The wildcard before it stops at the first dot of the path, hence one pattern for each dot a name may have before.
const endings = (extensions: readonly string[]) =>
  extensions.flatMap((extension) => [0, 1, 2, 3].map((dots) => `${".*\\\\.".repeat(dots)}.*\\\\.${extension}`));

/** The entries under "open with" of the Android activity, and the types the incoming plugin checks a file against. */
export function androidDocuments(types: readonly FileType[]): { activity: string[]; application: string[] } {
  if (!types.length) return { activity: [], application: [] };
  const filter = (data: string[]) =>
    [
      "<intent-filter>",
      `    <action android:name="android.intent.action.VIEW" />`,
      `    <category android:name="android.intent.category.DEFAULT" />`,
      ...data.map((attributes) => `    <data ${attributes} />`),
      "</intent-filter>",
    ].join("\n            ");
  const mimes = types.flatMap(({ mime }) => (mime === "text/csv" ? [mime, "text/comma-separated-values"] : [mime]));
  const unknown = types.filter((type) => !isUsual(type));
  return {
    activity: [
      filter([
        `android:scheme="content"`,
        ...[...new Set(mimes)].map((mime) => `android:mimeType="${escapeXml(mime)}"`),
      ]),
      ...(unknown.length
        ? [
            filter([
              `android:scheme="content" android:host="*" android:mimeType="*/*"`,
              ...endings(unknown.flatMap(({ extensions }) => extensions)).map(
                (path) => `android:pathPattern="${path}"`,
              ),
            ]),
          ]
        : []),
    ],
    application: [
      `<meta-data android:name="com.akanjs.incoming.documents" android:value="${escapeXml(
        JSON.stringify(types.map(({ mime, extensions }) => ({ mime, extensions }))),
      )}" />`,
    ],
  };
}
