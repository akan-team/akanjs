const FAMILIES: Record<string, string> = {
  image: "public.image",
  video: "public.movie",
  audio: "public.audio",
  text: "public.text",
  font: "public.font",
};
const TYPES: Record<string, string> = {
  "application/epub+zip": "org.idpf.epub-container",
  "application/gzip": "org.gnu.gnu-zip-archive",
  "application/json": "public.json",
  "application/msword": "com.microsoft.word.doc",
  "application/pdf": "com.adobe.pdf",
  "application/rtf": "public.rtf",
  "application/vnd.ms-excel": "com.microsoft.excel.xls",
  "application/vnd.ms-powerpoint": "com.microsoft.powerpoint.ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "org.openxmlformats.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "org.openxmlformats.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "org.openxmlformats.wordprocessingml.document",
  "application/xml": "public.xml",
  "application/zip": "public.zip-archive",
  "audio/mp4": "public.mpeg-4-audio",
  "audio/mpeg": "public.mp3",
  "audio/wav": "com.microsoft.waveform-audio",
  "image/gif": "com.compuserve.gif",
  "image/heic": "public.heic",
  "image/jpeg": "public.jpeg",
  "image/png": "public.png",
  "image/svg+xml": "public.svg-image",
  "image/tiff": "public.tiff",
  "image/webp": "org.webmproject.webp",
  "text/calendar": "com.apple.ical.ics",
  "text/csv": "public.comma-separated-values-text",
  "text/html": "public.html",
  "text/plain": "public.plain-text",
  "text/vcard": "public.vcard",
  "video/mp4": "public.mpeg-4",
  "video/quicktime": "com.apple.quicktime-movie",
};

/** Apple's name for a MIME type. One without falls back to its family's, so the app checks what it is handed. */
export const appleType = (mime: string) => TYPES[mime] ?? FAMILIES[mime.split("/")[0] ?? ""] ?? "public.data";

/** Whether Apple's systems have a name for just this type, or for just this family. */
export const knowsAppleType = (mime: string) =>
  mime.endsWith("/*") ? Object.hasOwn(FAMILIES, mime.slice(0, -2)) : Object.hasOwn(TYPES, mime);
