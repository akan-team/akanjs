"use client";

import { usePage } from "akanjs/client";
import { useMemo } from "react";

import { docPill, DocTable, SummaryCard, SummaryGrid } from "../Reference";
import type { ZoneProps } from "./Doc";
import { docText, fieldCountText, headsOf } from "./docText";
import {
  databaseModelVariants,
  type DatabaseSchema,
  type FieldSchema,
  getConstantSchemaDoc,
  getVariantTitle,
  type ScalarSchema,
} from "./schemaDoc";

const printTable = "print:overflow-visible print:rounded-none print:border-0";

export const Print = ({ models, scalars, enums, include, exclude, libs }: ZoneProps) => {
  const { l } = usePage();
  const schemaDoc = useMemo(
    () => getConstantSchemaDoc({ models, scalars, enums, include, exclude, libs }),
    [models, scalars, enums, include, exclude, libs],
  );
  return (
    <div className="flex flex-col gap-10 bg-background text-foreground print:bg-white print:text-black">
      <div className="break-after-page">
        <div className="text-4xl font-bold">{l.trans(docText.printTitle)}</div>
        <div className="mt-2 text-foreground/70 print:text-black">{l.trans(docText.summary)}</div>
        <SummaryGrid className="mt-6">
          <SummaryCard label={l.trans(docText.databaseModels)} value={schemaDoc.databases.length} />
          <SummaryCard label={l.trans(docText.scalarModels)} value={schemaDoc.scalars.length} />
          <SummaryCard label={l.trans(docText.enums)} value={schemaDoc.enums.length} />
          <SummaryCard label={l.trans(docText.relations)} value={schemaDoc.relations.length} />
        </SummaryGrid>
      </div>
      {schemaDoc.databases.map((database) => (
        <PrintDatabase key={database.refName} database={database} />
      ))}
      {schemaDoc.scalars.length ? (
        <section className="flex break-before-page flex-col gap-4">
          <PrintSectionTitle title={l.trans(docText.scalarModels)} />
          {schemaDoc.scalars.map((scalar) => (
            <PrintScalar key={scalar.refName} scalar={scalar} />
          ))}
        </section>
      ) : null}
      {schemaDoc.enums.length ? (
        <section className="flex break-before-page flex-col gap-4">
          <PrintSectionTitle title={l.trans(docText.enums)} />
          <PrintEnumTable enums={schemaDoc.enums} />
        </section>
      ) : null}
    </div>
  );
};
const PrintDatabase = ({ database }: { database: DatabaseSchema }) => {
  const { l } = usePage();
  return (
    <section className="flex break-after-page flex-col gap-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-3xl font-bold">{database.modelName}</div>
          <div className={docPill("info", "font-mono print:border print:border-black print:bg-white print:text-black")}>
            {database.refName}
          </div>
        </div>
        <div className="mt-2 text-foreground/70 print:text-black">{l._(`${database.refName}.modelDesc`)}</div>
      </div>
      {databaseModelVariants.map((variantKey) => {
        const variant = database.variants[variantKey];
        return (
          <div key={variantKey} className="flex flex-col gap-2">
            <PrintVariantHeader
              title={variant.modelName}
              badge={getVariantTitle(variant.variant)}
              fields={variant.fields.length}
            />
            <PrintFieldTable refName={variant.refName} fields={variant.fields} />
          </div>
        );
      })}
    </section>
  );
};

const PrintScalar = ({ scalar }: { scalar: ScalarSchema }) => {
  const { l } = usePage();
  return (
    <section className="flex break-inside-avoid flex-col gap-3">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-2xl font-bold">{scalar.modelName}</div>
          <div
            className={docPill("muted", "font-mono print:border print:border-black print:bg-white print:text-black")}
          >
            {scalar.refName}
          </div>
        </div>
        <div className="mt-1 text-foreground/70 print:text-black">{l._(`${scalar.refName}.modelDesc`)}</div>
      </div>
      <PrintFieldTable refName={scalar.refName} fields={scalar.fields} />
    </section>
  );
};

const PrintSectionTitle = ({ title }: { title: string }) => <div className="text-3xl font-bold">{title}</div>;

const PrintVariantHeader = ({ title, badge, fields }: { title: string; badge: string; fields: number }) => {
  const { l } = usePage();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="text-xl font-extrabold">{title}</div>
      <div className={docPill("muted", "print:border print:border-black")}>{badge}</div>
      <div className="text-sm text-foreground/60 print:text-black">{l.trans(fieldCountText(fields))}</div>
    </div>
  );
};

const PrintFieldTable = ({ refName, fields }: { refName: string; fields: FieldSchema[] }) => {
  const { l } = usePage();
  return (
    <DocTable
      className={printTable}
      head={headsOf(l, [
        "key",
        "type",
        "required",
        "fieldType",
        "relation",
        "default",
        "constraints",
        "enum",
        "description",
        "detail",
      ])}
    >
      {fields.map((field) => (
        <tr key={field.key} className="break-inside-avoid">
          <td>
            <div className="font-bold">{field.key}</div>
            <div className="text-xs text-foreground/60 print:text-black">{l._(`${refName}.${field.key}`)}</div>
          </td>
          <td>{field.typeLabel}</td>
          <td>{l.trans(field.required ? docText.required : docText.optional)}</td>
          <td>
            <div>{field.fieldType}</div>
            {!field.select ? <div>select:false</div> : null}
            {field.immutable ? <div>immutable</div> : null}
          </td>
          <td>{getPrintRelation(field)}</td>
          <td>{field.defaultLabel ?? "-"}</td>
          <td>{field.constraints.length ? field.constraints.join(", ") : "-"}</td>
          <td>{field.enumValues ? `${field.enumRefName ?? "enum"}: ${field.enumValues.join(", ")}` : "-"}</td>
          <td>{l._(`${refName}.${field.key}.desc`)}</td>
          <td>
            <PrintFieldDetail field={field} />
          </td>
        </tr>
      ))}
    </DocTable>
  );
};

const PrintFieldDetail = ({ field }: { field: FieldSchema }) => {
  const details = [
    field.ref ? `ref: ${field.ref}` : null,
    field.refPath ? `refPath: ${field.refPath}` : null,
    field.refType ? `refType: ${field.refType}` : null,
    field.exampleLabel ? `example: ${field.exampleLabel}` : null,
    Object.keys(field.meta).length ? `meta: ${JSON.stringify(field.meta)}` : null,
  ].filter((detail): detail is string => !!detail);
  return details.length ? <div className="text-xs whitespace-pre-wrap">{details.join("\n")}</div> : "-";
};

const PrintEnumTable = ({ enums }: { enums: ReturnType<typeof getConstantSchemaDoc>["enums"] }) => {
  const { l } = usePage();
  return (
    <DocTable className={printTable} head={headsOf(l, ["key", "refName", "type", "values", "descriptions", "usedBy"])}>
      {enums.map((enumSchema) => (
        <tr key={enumSchema.key} className="break-inside-avoid">
          <td>{enumSchema.key}</td>
          <td>{enumSchema.refName}</td>
          <td>{enumSchema.typeName}</td>
          <td>{enumSchema.values.join(", ")}</td>
          <td>
            {enumSchema.values.map((value) => (
              <div key={String(value)}>
                {String(value)}: {l._(`${enumSchema.refName}.${value}`)}
              </div>
            ))}
          </td>
          <td>
            {enumSchema.usedBy.length
              ? enumSchema.usedBy
                  .map((usage) => `${usage.refName}.${usage.fieldKey} (${getVariantTitle(usage.variant)})`)
                  .join(", ")
              : "-"}
          </td>
        </tr>
      ))}
    </DocTable>
  );
};

const getPrintRelation = (field: FieldSchema) => {
  const parts = [
    field.relationLabel,
    field.typeRefName ? `target: ${field.typeRefName}` : null,
    field.ref ? `ref: ${field.ref}` : null,
    field.refPath ? `path: ${field.refPath}` : null,
  ].filter((part): part is string => !!part);
  return parts.length ? parts.join("\n") : "-";
};
