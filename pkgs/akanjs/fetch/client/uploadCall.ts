import { type FetchPolicy, fileUploadContract, resolveFileUploadCapability } from "akanjs/common";
import type { SerializedEndpoint, SerializedSignal } from "akanjs/signal";
import type {} from "../../client/pageNotices";
import { FetchClientError } from "./fetchClientError";
import type { FetchHandler } from "./fetchClientTypes";

export interface UploadHost {
  serializedSignal(): { [key: string]: SerializedSignal };
  bridged(): boolean;
  /** Throws where `name` may not be called: in an MCP App view's load, and in a server render. */
  refuse(name: string, option?: FetchPolicy): void;
  write(send: () => Promise<unknown>, keepsReads?: boolean): Promise<unknown>;
  post(
    capability: { endpointKey: string; prefix?: string },
    endpoint: SerializedEndpoint,
    body: FormData,
    option?: FetchPolicy,
  ): Promise<unknown>;
}

export const uploadCallOf = (host: UploadHost) => {
  const send = async (fileList: FileList | File[], type: string, parentId?: string, option?: FetchPolicy) => {
    //? A host relays JSON tool calls and MCP refuses a file upload: a bridged view has no way to send the bytes.
    if (host.bridged())
      throw new FetchClientError(
        "uploadUnavailable",
        "File upload is unavailable in an MCP App view: its host relays tool calls, not files.",
      );
    const serializedSignal = host.serializedSignal();
    const cap = resolveFileUploadCapability(serializedSignal);
    const endpoint = cap ? serializedSignal[cap.refName]?.endpoint[cap.endpointKey] : undefined;
    if (!cap || !endpoint)
      throw new FetchClientError(
        "uploadUnavailable",
        "File upload is not configured. Mark an upload mutation with { fileUpload: true } (e.g. shared FileEndpoint.addFiles).",
      );
    const { fields, buildMetas } = fileUploadContract;
    const formData = new FormData();
    for (let i = 0; i < fileList.length; i++) formData.append(fields.files, fileList[i]);
    formData.append(fields.metas, JSON.stringify(buildMetas(fileList)));
    formData.append(fields.type, type);
    if (parentId) formData.append(fields.parentId, parentId);
    const ended = globalThis.__AKAN_WRITE_SENT__?.(new Map());
    try {
      return await host.post(cap, endpoint, formData, option);
    } finally {
      ended?.(false);
    }
  };
  return (name: string, fileList: FileList | File[], type: string, parentId?: string, option?: FetchPolicy) => {
    host.refuse(name, option);
    return host.write(() => send(fileList, type, parentId, option), option?.keepsReads);
  };
};

export const uploadFilesOf =
  (upload: FetchHandler): FetchHandler =>
  (...args) =>
    upload("uploadFiles", ...args);

export const hasUploadFilesEndpoint = (serializedSignal: { [key: string]: SerializedSignal }) =>
  Object.values(serializedSignal).some(({ endpoint }) => "uploadFiles" in endpoint);
