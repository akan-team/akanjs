import { MIME } from "../../../core/src/contract.ts";
import { type FileType, inFamily, unusualExtensions, usualExtensions } from "../../../core/src/fileTypes.ts";
import type { IncomingDocumentConfig } from "../config.ts";
import type { PlistValue } from "./plist.ts";
import { appleType, knowsAppleType } from "./uti.ts";
import { escapeXml } from "./xml.ts";

const TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/([a-z0-9][a-z0-9!#$&^_.+-]*|\*)$/;
const EXTENSION = /^[a-z0-9][a-z0-9-]{0,15}$/;
const UTI = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const APPLES = /^(public|dyn|com\.apple)\./;

/**
 * A type or an ending the systems know by another name: Apple's would offer the app for no such file, and Linux may call
 * every such file of the person by it.
 */
function mistakenTypes(at: string, { mime = "", extensions = [], role, uti }: Partial<IncomingDocumentConfig>) {
  const owned = role === "owner";
  if (owned && usualExtensions(mime).length)
    return [
      `${at}.mime: other apps make ${mime} too. An app owns a type of its own, such as "application/vnd.example.board"`,
    ];
  if (mime.endsWith("/*") && !knowsAppleType(mime) && !(uti && APPLES.test(uti)))
    return [`${at}.mime: iPhone and Mac know no family ${mime}. Write each of its types as an entry of its own`];
  return extensions.flatMap((extension) => {
    const known = MIME[extension];
    if (!known || (!owned && (known === mime || inFamily(mime, known)))) return [];
    return owned
      ? [
          `${at}.extensions: .${extension} is ${known}, which other apps make too. Write role "viewer" and mime "${known}" to open it`,
        ]
      : [
          `${at}.extensions: .${extension} is ${known}. Write mime "${known}" for it, in an entry of its own if this one has other endings`,
        ];
  });
}

export function documentProblems(documents: unknown): string[] {
  if (documents === undefined) return [];
  if (!Array.isArray(documents) || !documents.length) return ["incoming.documents must be a list of file types"];
  const seen = new Map<string, string>();
  return documents.flatMap((entry: Partial<IncomingDocumentConfig> | null, i) => {
    const at = `incoming.documents[${i}]`;
    if (!entry || typeof entry !== "object") return [`${at} must be an object`];
    const { name, mime, extensions, role, uti } = entry;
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
    if (uti !== undefined && (typeof uti !== "string" || !UTI.test(uti) || (role === "owner" && APPLES.test(uti))))
      problems.push(`${at}.uti: ${JSON.stringify(uti)} is not an identifier such as "com.example.board"`);
    if (role === "owner" && mime.endsWith("/*")) problems.push(`${at}: an app owns one type, not the family ${mime}`);
    if (!extensions?.length && !usualExtensions(mime).length)
      problems.push(`${at}.extensions are needed: ${mime} has none of its own`);
    if (!problems.length) problems.push(...mistakenTypes(at, { mime, extensions, role, uti }));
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
  documents.map(({ name, mime, extensions, role, uti }) => ({
    name: name.trim(),
    mime,
    extensions: extensions?.length ? [...new Set(extensions)] : usualExtensions(mime),
    own: role === "owner",
    ...(uti ? { uti } : {}),
  }));

/** The type as Apple's systems know it, and what they have to be told of it. */
function appleNames(type: FileType, appId: string): { identifiers: string[]; declaration: PlistValue | null } {
  const known = type.own || type.uti ? undefined : knowsAppleType(type.mime) ? appleType(type.mime) : undefined;
  const extensions = known ? unusualExtensions(type) : type.extensions;
  if (!extensions.length || (type.uti && APPLES.test(type.uti)))
    return { identifiers: [known ?? type.uti ?? ""], declaration: null };
  const own = type.uti ?? `${appId}.${extensions[0]}`;
  return {
    identifiers: known ? [known, own] : [own],
    declaration: {
      UTTypeIdentifier: own,
      UTTypeDescription: type.name,
      UTTypeConformsTo: known ? [known] : ["public.data", "public.content"],
      UTTypeTagSpecification: {
        "public.filename-extension": extensions,
        ...(known ? {} : { "public.mime-type": [type.mime] }),
      },
    },
  };
}

/** What an Info.plist says of the files the app opens. */
export function appleDocuments(
  types: readonly FileType[],
  appId: string,
  os: "ios" | "macos",
): Record<string, PlistValue> {
  if (!types.length) return {};
  const named = types.map((type) => ({ type, ...appleNames(type, appId) }));
  const declared = (own: boolean) =>
    named.flatMap(({ type, declaration }) => (declaration && type.own === own ? [declaration] : []));
  const [exported, imported] = [declared(true), declared(false)];
  return {
    CFBundleDocumentTypes: named.map(({ type, identifiers }) => ({
      CFBundleTypeName: type.name,
      CFBundleTypeRole: "Viewer",
      LSHandlerRank: type.own ? "Owner" : "Alternate",
      LSItemContentTypes: identifiers,
    })),
    ...(exported.length ? { UTExportedTypeDeclarations: exported } : {}),
    ...(imported.length ? { UTImportedTypeDeclarations: imported } : {}),
    //? Files shows a preview at a tap unless the app opens a file where it is; the plugin then copies it.
    ...(os === "ios"
      ? {
          LSSupportsOpeningDocumentsInPlace: true,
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
  const unknown = types.flatMap(unusualExtensions);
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
              ...endings(unknown).map((path) => `android:pathPattern="${path}"`),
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
