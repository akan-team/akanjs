"use client";
import { type cnst, fetch, msg } from "@libs/shared/client";
import { untilAnswered } from "@libs/util/common";
import { Upload } from "@libs/util/ui";
import type { ProtoLightFile } from "akanjs/constant";
import type { SliceMeta } from "akanjs/fetch";
import { formUploadOf, useFieldTool, useFileFieldTool } from "akanjs/store";
import { Field as AkanField } from "akanjs/ui";
import { useInterval } from "akanjs/webkit";
import { type ReactNode, useReducer, useRef } from "react";

import { filesOf, uploaderOf } from "./field.util";
import { fieldFilesOf, type FileHolder } from "./fieldFiles";
import { showUploadError } from "./showUploadError";

interface FieldUploadOptions<T extends cnst.LightFile> {
  slice: SliceMeta;
  held: T[];
  hold: (files: T[]) => void;
  /** The field's `onChange`: a generated setter uploads through its form. */
  setter: unknown;
  isSingle?: boolean;
  maxlength?: number;
}
const useFieldUpload = <T extends cnst.LightFile>({
  slice,
  held,
  hold,
  setter,
  isSingle,
  maxlength,
}: FieldUploadOptions<T>) => {
  const [, drawAgain] = useReducer((draws: number) => draws + 1, 0);
  const holder = useRef<FileHolder<T>>({ held, hold, drawAgain }).current;
  Object.assign(holder, { held, hold });
  const files = useRef(fieldFilesOf(holder)).current;
  const upload = uploaderOf<T>(slice);
  const formUpload = formUploadOf(setter);
  useInterval(async () => {
    const uploadingFiles = held.filter((file) => file.status === "uploading");
    if (!uploadingFiles.length) return;
    const updatedFiles = await Promise.all(
      uploadingFiles.map(async (file) => (await fetch.file(file.id, untilAnswered)) as unknown as T),
    );
    if (formUpload) formUpload.refresh(updatedFiles);
    else files.refresh(updatedFiles);
  }, 1000);
  const send = async (picked: File[]) => {
    if (formUpload) return await formUpload.upload(picked);
    try {
      await (isSingle ? files.replace(upload(picked)) : files.add(upload(picked)));
    } catch (error) {
      showUploadError(error);
      throw error;
    }
  };
  return async (picked: File | File[] | FileList) => {
    const pickedFiles = filesOf(picked);
    if (maxlength !== undefined && !files.hasRoomFor(pickedFiles.length, maxlength)) {
      msg.warning("file.maxFilesExceeded", { data: { max: maxlength } });
      return;
    }
    await files.sending(pickedFiles.length, () => send(pickedFiles));
  };
};

interface ImgProps<T extends cnst.LightFile> {
  label?: string;
  desc?: string;
  styleType?: "circle" | "square";
  layout?: "stack" | "inline";
  labelClassName?: string;
  uploadClassName?: string;
  wrapperClassName?: string;
  className?: string;
  nullable?: boolean;
  slice: SliceMeta;
  value: T | null;
  onChange: (file: T | null) => void;
  /**
   * 대화가 이 칸에 넣을 수 있는 그림. 넘기지 않으면 에이전트 도구가 아예 안 선다 — 후보가 없는 칸에
   * 모든 id 를 거절하는 도구가 서면 안 된다(`useFileFieldTool`).
   */
  read?: () => readonly T[];
  disabled?: boolean;
  aspectRatio?: number[];
  /** `Upload.Image`'s: names the field, so that a photo Android ended the app for comes back to it. */
  restoreKey?: string;
  renderEmpty?: () => ReactNode;
}
export const Img = <T extends cnst.LightFile = cnst.File>({
  label,
  desc,
  styleType = "circle",
  layout,
  labelClassName,
  uploadClassName,
  wrapperClassName,
  className,
  nullable,
  value,
  slice,
  onChange,
  read,
  disabled,
  aspectRatio,
  restoreKey,
  renderEmpty,
}: ImgProps<T>) => {
  useFieldTool(onChange, { disabled });
  useFileFieldTool(onChange, { read, label: (file) => file.filename, disabled });
  const upload = useFieldUpload<T>({
    slice,
    held: value ? [value] : [],
    hold: ([file]) => onChange(file ?? null),
    setter: onChange,
    isSingle: true,
  });
  return (
    <AkanField.Shell
      group
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
    >
      <Upload.Image
        className={uploadClassName}
        wrapperClassName={wrapperClassName}
        type="image"
        styleType={styleType}
        layout={layout}
        aspectRatio={aspectRatio}
        protoFile={value}
        disabled={disabled}
        restoreKey={restoreKey}
        renderEmpty={renderEmpty}
        onSave={upload}
        onRemove={() => {
          onChange(null);
        }}
      />
    </AkanField.Shell>
  );
};

interface ImgsProps<T extends cnst.LightFile> {
  label?: string;
  desc?: string;
  labelClassName?: string;
  uploadClassName?: string;
  className?: string;
  slice: SliceMeta;
  render?: (file: T) => ReactNode;
  value: T[];
  onChange: (files: T[]) => void;
  /**
   * 대화가 이 칸에 넣을 수 있는 그림. 넘기지 않으면 에이전트 도구가 아예 안 선다 — 후보가 없는 칸에
   * 모든 id 를 거절하는 도구가 서면 안 된다(`useFileFieldTool`).
   */
  read?: () => readonly T[];
  disabled?: boolean;
  minlength?: number;
  maxlength?: number;
  /** As in `Img`. */
  restoreKey?: string;
}

export const Imgs = <T extends cnst.LightFile = cnst.File>({
  className,
  label,
  desc,
  labelClassName,
  uploadClassName,
  render,
  value,
  onChange,
  slice,
  read,
  minlength,
  maxlength,
  disabled,
  restoreKey,
}: ImgsProps<T>) => {
  useFieldTool(onChange, { disabled });
  useFileFieldTool(onChange, { read, label: (file) => file.filename, min: minlength, max: maxlength, disabled });
  const upload = useFieldUpload<T>({ slice, held: value, hold: onChange, setter: onChange, maxlength });
  return (
    <AkanField.Shell
      group
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={!minlength}
    >
      <Upload.Images
        uploadClassName={uploadClassName}
        multiple
        fileList={value}
        disabled={disabled}
        maxCount={maxlength}
        render={render as unknown as (file: ProtoLightFile) => ReactNode}
        styleType="square"
        restoreKey={restoreKey}
        onRemove={(file: File | FileList) => {
          onChange(value.filter((f) => f.id !== (file as unknown as ProtoLightFile).id));
        }}
        onSave={upload}
      />
    </AkanField.Shell>
  );
};

interface FileProps<T extends cnst.LightFile> {
  label?: string;
  desc?: string;
  labelClassName?: string;
  className?: string;
  uploadClassName?: string;
  render?: (file: T) => ReactNode;
  slice: SliceMeta;
  nullable?: boolean;
  value: T | null;
  onChange: (file: T | null) => void;
  disabled?: boolean;
  accept?: string;
}
export const File = <T extends cnst.LightFile = cnst.File>({
  label,
  desc,
  labelClassName,
  uploadClassName,
  className,
  render,
  nullable,
  value,
  onChange,
  slice,
  disabled,
  accept,
}: FileProps<T>) => {
  useFieldTool(onChange, { disabled });
  const upload = useFieldUpload<T>({
    slice,
    held: value ? [value] : [],
    hold: ([file]) => onChange(file ?? null),
    setter: onChange,
    isSingle: true,
  });
  return (
    <AkanField.Shell
      group
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
    >
      <Upload.File
        render={render as unknown as (file: ProtoLightFile) => ReactNode}
        uploadClassName={uploadClassName}
        disabled={disabled}
        accept={accept}
        file={value}
        onRemove={() => {
          onChange(null);
        }}
        onChange={upload}
      />
    </AkanField.Shell>
  );
};

interface FilesProps<T extends cnst.LightFile> {
  label?: string;
  desc?: string;
  labelClassName?: string;
  className?: string;
  slice: SliceMeta;
  render?: (file: T) => ReactNode;
  value: T[];
  onChange: (files: T[]) => void;
  disabled?: boolean;
  minlength?: number;
  maxlength?: number;
}

export const Files = <T extends cnst.LightFile = cnst.File>({
  className,
  label,
  desc,
  labelClassName,
  render,
  value,
  onChange,
  slice,
  minlength,
  maxlength = 30,
  disabled,
}: FilesProps<T>) => {
  useFieldTool(onChange, { disabled });
  const upload = useFieldUpload<T>({ slice, held: value, hold: onChange, setter: onChange, maxlength });
  return (
    <AkanField.Shell
      group
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={!minlength}
    >
      <Upload.FileList
        multiple
        disabled={disabled}
        maxCount={maxlength}
        render={render as unknown as (file: ProtoLightFile) => ReactNode}
        fileList={value}
        onRemove={(file: ProtoLightFile) => {
          onChange(value.filter((f) => f.id !== file.id));
        }}
        onChange={upload}
      />
    </AkanField.Shell>
  );
};
