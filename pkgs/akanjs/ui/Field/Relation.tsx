"use client";
import type { DataList } from "akanjs/base";
import type { SliceMeta } from "akanjs/fetch";
import { useFieldTool, useRelationFieldTool } from "akanjs/store";
import type { ReactNode } from "react";
import { agentAttrs } from "../agentAttrs";
import { Select } from "../Select";
import { type FieldNameProps, FieldShell } from "./FieldShell";
import { useRelationOptions } from "./useRelationOptions";

interface UnresolvedProps {
  id: string;
}
/** A row nothing could resolve — removed, unreadable, or still being read. The id beats an empty control. */
const Unresolved = ({ id }: UnresolvedProps) => <span className="font-mono text-foreground/60">{id}</span>;

const renderRow = <Light extends { id: string }>(
  models: DataList<Light>,
  id: string,
  render: (model: Light) => ReactNode,
) => {
  const model = models.get(id);
  return model ? render(model) : <Unresolved id={id} />;
};

interface RelationProps<Light, Sort> extends FieldNameProps {
  label?: string;
  desc?: string;
  labelClassName?: string;
  className?: string;
  disabled?: boolean;
  nullable?: boolean;
  initArgs?: any[];
  slice: SliceMeta<Sort>;
  /** Either one gives the field its own option window, leaving the slice's list on the page as it is. */
  limit?: number;
  sort?: NoInfer<Sort> & string;
  onSearch?: (text: string) => void;
  sortOption?: (a: Light, b: Light) => number;
}
export interface ParentProps<Light, Sort = unknown> extends RelationProps<Light, Sort> {
  selectClassName?: string;
  value: Light | null;
  onChange: (value: Light | null) => void;
  renderOption: (model: Light) => ReactNode;
  renderSelected?: (value: Light) => ReactNode;
}
export const Parent = <Light extends { id: string }, Sort = unknown>({
  label,
  desc,
  labelClassName,
  selectClassName,
  className,
  nullable,
  disabled,
  initArgs,
  limit,
  sort,
  slice,
  value,
  onChange,
  onSearch,
  sortOption,
  renderOption,
  renderSelected = renderOption,
  "aria-label": ariaLabel,
}: ParentProps<Light, Sort>) => {
  const { models, options, optionLabel, listLoading, load, read } = useRelationOptions<Light>({
    slice,
    ids: value ? [value.id] : [],
    pinned: [value],
    initArgs,
    limit,
    sort,
    sortOption,
    renderOption,
  });
  useRelationFieldTool(onChange, { read, load, label: optionLabel, disabled });

  return (
    <FieldShell
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
      required={!nullable}
    >
      <Select<string | null, false, true>
        nullable={nullable}
        selectClassName={selectClassName}
        value={value?.id ?? null}
        searchable
        loading={listLoading}
        options={options}
        renderOption={(modelId) => (modelId ? renderRow(models, modelId, renderOption) : null)}
        renderSelected={(modelId) => (modelId ? renderRow(models, modelId, renderSelected) : null)}
        onChange={(modelId) => {
          onChange(modelId ? (models.get(modelId) ?? null) : null);
        }}
        disabled={disabled}
        onOpen={load}
        onSearch={onSearch}
      />
    </FieldShell>
  );
};

export interface ParentIdProps<Light, Sort = unknown> extends RelationProps<Light, Sort> {
  selectClassName?: string;
  value: string | null;
  onChange: (id: string | null, model: Light | null) => void;
  renderOption?: (model: Light) => ReactNode;
  renderSelected?: (value: Light) => ReactNode;
}
export const ParentId = <Light extends { id: string }, Sort = unknown>({
  label,
  desc,
  className,
  selectClassName,
  labelClassName,
  nullable,
  disabled,
  initArgs,
  limit,
  sort,
  slice,
  value,
  onChange,
  onSearch,
  sortOption,
  renderOption,
  renderSelected = renderOption,
  "aria-label": ariaLabel,
}: ParentIdProps<Light, Sort>) => {
  const { models, options, optionLabel, listLoading, load } = useRelationOptions<Light>({
    slice,
    ids: value ? [value] : [],
    initArgs,
    limit,
    sort,
    sortOption,
    renderOption,
  });
  // The id *is* the value here, so the ordinary field setter describes it — no lookup, unlike `Parent`.
  useFieldTool(onChange, { disabled });

  return (
    <FieldShell
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
      required={!nullable}
    >
      <Select<string | null, false, true>
        nullable={nullable}
        searchable
        selectClassName={selectClassName}
        value={value}
        loading={listLoading}
        options={options}
        renderOption={(renderId) => (renderId ? renderRow(models, renderId, renderOption ?? optionLabel) : null)}
        renderSelected={(renderId) => (renderId ? renderRow(models, renderId, renderSelected ?? optionLabel) : null)}
        disabled={disabled}
        onOpen={load}
        onChange={(modelId) => {
          if (modelId) onChange(modelId, models.get(modelId) ?? null);
          else onChange(null, null);
        }}
        onSearch={onSearch}
      />
    </FieldShell>
  );
};

export interface ChildrenProps<Light, Sort = unknown> extends RelationProps<Light, Sort> {
  selectClassName?: string;
  value: Light[] | null;
  onChange: (value: Light[]) => void;
  renderOption: (model: Light) => ReactNode;
  renderSelected?: (value: Light) => ReactNode;
}
export const Children = <Light extends { id: string }, Sort = unknown>({
  label,
  desc,
  labelClassName,
  selectClassName,
  className,
  nullable,
  disabled,
  initArgs,
  limit,
  sort,
  slice,
  value,
  onChange,
  onSearch,
  sortOption,
  renderOption,
  renderSelected = renderOption,
  "aria-label": ariaLabel,
}: ChildrenProps<Light, Sort>) => {
  const { models, options, optionLabel, listLoading, load, read } = useRelationOptions<Light>({
    slice,
    ids: (value ?? []).map((model) => model.id),
    pinned: value ?? [],
    initArgs,
    limit,
    sort,
    sortOption,
    renderOption,
  });
  useRelationFieldTool(onChange, { read, load, label: optionLabel, disabled });

  return (
    <FieldShell
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
      required={!nullable}
    >
      <Select
        nullable={nullable}
        searchable
        selectClassName={selectClassName}
        multiple
        value={(value ?? []).map((model) => model.id)}
        loading={listLoading}
        options={options}
        disabled={disabled}
        onOpen={load}
        renderOption={(modelId: string) => renderRow(models, modelId, renderOption)}
        renderSelected={(modelId: string) => renderRow(models, modelId, renderSelected)}
        onChange={(modelIds: string[]) => {
          onChange(modelIds.map((id) => models.get(id)).filter((model): model is Light => !!model));
        }}
        onSearch={onSearch}
      />
    </FieldShell>
  );
};

export interface ChildrenIdProps<Light, Sort = unknown> extends RelationProps<Light, Sort> {
  value: string[] | null;
  onChange: (value: string[]) => void;
  renderOption: (model: Light) => ReactNode;
}
export const ChildrenId = <Light extends { id: string }, Sort = unknown>({
  label,
  desc,
  labelClassName,
  className,
  nullable,
  disabled,
  initArgs,
  limit,
  sort,
  slice,
  value,
  onChange,
  onSearch,
  sortOption,
  renderOption,
  "aria-label": ariaLabel,
}: ChildrenIdProps<Light, Sort>) => {
  const { models, options, listLoading, load } = useRelationOptions<Light>({
    slice,
    ids: value ?? [],
    initArgs,
    limit,
    sort,
    sortOption,
    renderOption,
  });
  // The ids *are* the value here, so the ordinary field setter describes them — no lookup, unlike `Children`.
  useFieldTool(onChange, { disabled });

  return (
    <FieldShell
      aria-label={ariaLabel}
      attrs={agentAttrs(onChange)}
      className={className}
      labelClassName={labelClassName}
      label={label}
      desc={desc}
      nullable={nullable}
      required={!nullable}
    >
      <Select
        nullable={nullable}
        searchable
        multiple
        value={value ?? []}
        loading={listLoading}
        options={options}
        renderOption={(renderId: string) => renderRow(models, renderId, renderOption)}
        renderSelected={(renderId: string) => renderRow(models, renderId, renderOption)}
        disabled={disabled}
        onOpen={load}
        onChange={(modelIds) => {
          onChange(modelIds);
        }}
        onSearch={onSearch}
      />
    </FieldShell>
  );
};
