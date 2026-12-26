import type { IncomingConfig, IncomingShareConfig } from "../config.ts";
import { androidDocuments, documentProblems, documentTypes } from "./documents.ts";
import { escapeXml } from "./xml.ts";

export const DEFAULT_MAX_FILES = 10;
const MAX_FILES = 100;
const MIME = /^(\*\/\*|[a-z0-9][a-z0-9!#$&^_.+-]*\/([a-z0-9][a-z0-9!#$&^_.+-]*|\*))$/;

export function incomingConfigProblems(incoming: IncomingConfig | undefined): string[] {
  if (incoming === undefined) return [];
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return ["incoming must be an object"];
  return [...shareProblems(incoming.share), ...documentProblems(incoming.documents)];
}

function shareProblems(share: IncomingShareConfig | undefined): string[] {
  if (share === undefined) return [];
  if (!share || typeof share !== "object" || Array.isArray(share)) return ["incoming.share must be an object"];
  const problems: string[] = [];
  for (const key of ["text", "links"] as const)
    if (share[key] !== undefined && typeof share[key] !== "boolean")
      problems.push(`incoming.share.${key} must be true or false`);
  if (share.files !== undefined && !Array.isArray(share.files))
    problems.push('incoming.share.files must be a list of MIME types such as "image/*"');
  for (const type of Array.isArray(share.files) ? share.files : [])
    if (typeof type !== "string" || !MIME.test(type))
      problems.push(`incoming.share.files: ${JSON.stringify(type)} is not a lower case MIME type such as "image/*"`);
  if (
    share.maxFiles !== undefined &&
    !(Number.isInteger(share.maxFiles) && share.maxFiles >= 1 && share.maxFiles <= MAX_FILES)
  )
    problems.push(`incoming.share.maxFiles must be a whole number from 1 to ${MAX_FILES}`);
  if (!problems.length && !share.text && !share.links && !share.files?.length)
    problems.push("incoming.share takes nothing: set text, links or files");
  return problems;
}

/** What the native side of either phone checks a share against. */
export const shareRules = (share: IncomingShareConfig) => ({
  text: share.text === true,
  links: share.links === true,
  files: share.files ?? [],
  maxFiles: share.maxFiles ?? DEFAULT_MAX_FILES,
});

/** The MIME types Android knows a single shared thing by. */
export const androidShareTypes = (share: IncomingShareConfig): string[] => [
  ...new Set([...(share.text || share.links ? ["text/plain"] : []), ...androidFileTypes(share)]),
];

const androidFileTypes = ({ files = [] }: IncomingShareConfig) =>
  files.flatMap((type) => (type === "text/csv" ? [type, "text/comma-separated-values"] : [type]));

/** What the Android manifest says of `incoming`: the filters of the activity, and the rules the plugin checks against. */
export function androidIncoming({ share, documents }: IncomingConfig = {}): {
  activity: string[];
  application: string[];
} {
  const [shared, opened] = [androidShare(share), androidDocuments(documentTypes(documents))];
  return {
    activity: [...shared.activity, ...opened.activity],
    application: [...shared.application, ...opened.application],
  };
}

function androidShare(share: IncomingShareConfig | undefined): { activity: string[]; application: string[] } {
  if (!share) return { activity: [], application: [] };
  const files = androidFileTypes(share);
  const rules = shareRules(share);
  const filter = (action: string, types: string[]) =>
    [
      "<intent-filter>",
      `    <action android:name="android.intent.action.${action}" />`,
      `    <category android:name="android.intent.category.DEFAULT" />`,
      ...types.map((type) => `    <data android:mimeType="${escapeXml(type)}" />`),
      "</intent-filter>",
    ].join("\n            ");
  return {
    activity: [
      filter("SEND", androidShareTypes(share)),
      ...(files.length && rules.maxFiles > 1 ? [filter("SEND_MULTIPLE", files)] : []),
    ],
    application: [
      `<meta-data android:name="com.akanjs.incoming.share" android:value="${escapeXml(JSON.stringify(rules))}" />`,
    ],
  };
}
