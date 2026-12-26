/** app.fileName: what executables, the Swift module and archives are named. */
export const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The last part of the app id, lowercased: "com.example.Notes" → "notes". */
export function defaultFileName(id: string): string {
  const tail = id.split(".").pop() ?? "app";
  const name = tail.toLowerCase().replace(/[^a-z0-9._-]/g, "");
  return FILE_NAME.test(name) ? name : "app";
}

// An akan app's default is its folder's name, not defaultFileName: installed apps and their update archives carry it.
/** @internal */
export function folderFileName(folder: string): string {
  return /[^-.](?:.*[^-.])?/.exec(folder.replace(/[^A-Za-z0-9._-]/g, "-"))?.[0] ?? "app";
}
