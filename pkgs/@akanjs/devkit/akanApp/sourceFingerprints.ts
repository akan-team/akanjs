/** `mtimeMs:size` per file. */
export type SourceFingerprints = ReadonlyMap<string, string>;

/** Only files in `before`: a file that did not exist then is not running anywhere. */
export const filesChangedSince = (before: SourceFingerprints, after: SourceFingerprints): string[] =>
  [...before].filter(([file, stamp]) => after.get(file) !== stamp).map(([file]) => file);
