"use client";
import { type cnst, Err, msg } from "@libs/shared/client";
import { addFileUntilActive } from "@libs/shared/webkit";
import type { ProtoFile } from "akanjs/constant";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AddFile } from "./editor.type";
import { normalizeUploadPolicy, type UploadPolicy, validateUploadFile } from "./upload";
import type { EditorUpload } from "./UploadContext";

interface EditorUploadHostOptions {
  editable: boolean;
  addFilesGql?: (fileList: FileList, id?: string) => Promise<(cnst.File | ProtoFile)[]>;
  addFile?: AddFile;
  uploadPolicy?: UploadPolicy;
  onUploadError?: (error: Error) => void;
  attachmentsRef: { current: cnst.File[] };
  onAttachmentsChangeRef: { current: ((files: cnst.File[]) => void) | undefined };
}

export const useEditorUploadHost = ({
  editable,
  addFilesGql,
  addFile,
  uploadPolicy,
  onUploadError,
  attachmentsRef,
  onAttachmentsChangeRef,
}: EditorUploadHostOptions) => {
  const addFileRef = useRef(addFile);
  addFileRef.current = addFile;
  const onUploadErrorRef = useRef(onUploadError);
  const mountedRef = useRef(false);
  const [uploadingNum, setUploadingNum] = useState(0);
  useEffect(() => {
    onUploadErrorRef.current = onUploadError;
  }, [onUploadError]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const policy = useMemo(() => normalizeUploadPolicy(uploadPolicy), [uploadPolicy]);

  const uploadFile = useCallback(
    async (file: File, accept?: string) => {
      if (!addFilesGql) throw new Err("shared.error.fileUploadNotConfigured");
      validateUploadFile(file, policy, attachmentsRef.current.length, accept);
      setUploadingNum((num) => num + 1);
      const uploaded = (await addFileUntilActive(file, addFilesGql).finally(() => {
        if (mountedRef.current) setUploadingNum((num) => num - 1);
      })) as cnst.File;
      // A form closed while its upload ran must not receive it: `addFile` writes whatever form is open now.
      if (!mountedRef.current) return null;
      if (addFileRef.current) await addFileRef.current(uploaded);
      const next = [...attachmentsRef.current.filter((attachment) => attachment.id !== uploaded.id), uploaded];
      attachmentsRef.current = next;
      onAttachmentsChangeRef.current?.(next);
      return uploaded;
    },
    [addFilesGql, policy],
  );

  const upload = useMemo<EditorUpload>(
    () => ({
      canUpload: editable && !!addFilesGql,
      policy,
      uploadFile,
      onError: (error) => {
        if (onUploadErrorRef.current) return onUploadErrorRef.current(error);
        const { error: key, data } = error as { error?: unknown; data?: Record<string, unknown> };
        const uploadFailed = "shared.error.fileUploadFailed";
        msg.error(typeof key === "string" ? (key as typeof uploadFailed) : uploadFailed, { data });
      },
    }),
    [editable, addFilesGql, policy, uploadFile],
  );
  return { upload, uploadingNum };
};
