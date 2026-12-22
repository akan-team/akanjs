//? RFC 6266: `filename*` (RFC 5987) carries the name, and the ASCII `filename` beside it is for readers that lack it.
export const contentDispositionOf = ({ fileName, inline = false }: { fileName?: string; inline?: boolean }): string => {
  const type = inline ? "inline" : "attachment";
  //? Security: a line break would start another header, and a path separator names a folder on the caller's disk.
  const name = fileName
    // oxlint-disable-next-line no-control-regex -- control characters are what this removes
    ?.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "")
    .replace(/[/\\]/g, "_")
    .toWellFormed()
    .trim();
  if (!name) return type;
  const ascii = name.replace(/[^\x20-\x7e]|["%]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
};
