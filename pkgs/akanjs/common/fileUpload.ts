/** @internal */
export const fileUploadContract = {
  //? No endpoint can be named this, so an app's own `uploadFiles` leaves the form's upload alone.
  handlerKey: "akan:uploadFiles",
  fields: { files: "files", metas: "metas", type: "type", parentId: "parentId" },
  buildMetas: (fileList: FileList | File[]) =>
    Array.from(fileList).map((f) => ({ lastModifiedAt: new Date(f.lastModified).toISOString(), size: f.size })),
} as const;

/** @internal */
export interface FileUploadCapability {
  refName: string;
  endpointKey: string;
  prefix?: string;
  sendsEach: boolean;
}

/** @internal */
export const resolveFileUploadCapability = (
  serializedSignal: Record<string, { prefix?: string; endpoint: Record<string, { fileUpload?: boolean | "each" }> }>,
): FileUploadCapability | null => {
  const matches: FileUploadCapability[] = [];
  for (const [refName, signal] of Object.entries(serializedSignal))
    for (const [endpointKey, endpoint] of Object.entries(signal.endpoint))
      if (endpoint.fileUpload)
        matches.push({ refName, endpointKey, prefix: signal.prefix, sendsEach: endpoint.fileUpload === "each" });
  if (matches.length > 1)
    console.warn(
      `[akan] Multiple fileUpload endpoints found (${matches
        .map((m) => `${m.refName}.${m.endpointKey}`)
        .join(", ")}). Using the first; mark only one mutation with { fileUpload: true }.`,
    );
  return matches[0] ?? null;
};
