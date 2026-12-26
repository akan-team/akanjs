// ios/ContactPickerPlugin.swift and android/ContactPickerPlugin.kt refuse the same empty fields and names.
import { checkFlag, checkObject, invalidArgs, isOneOf } from "../../../packages/core/src/args.ts";
import { contentLines, contentText } from "../../../packages/core/src/contentLines.ts";
import type { ContactField, NewContact, PickContactsOptions } from "./index.ts";

const FIELDS: readonly ContactField[] = ["name", "phones", "emails"];

export function checkPick(options: unknown): Required<PickContactsOptions> {
  const { fields, multiple } = checkObject(options);
  if (!Array.isArray(fields) || fields.length === 0 || !fields.every((field) => isOneOf(FIELDS, field)))
    throw invalidArgs(`fields must name at least one of ${FIELDS.join(", ")}`);
  return { fields, multiple: checkFlag(multiple, "multiple") };
}

function checkTexts(value: unknown, key: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((text) => typeof text === "string"))
    throw invalidArgs(`${key} must be an array of strings`);
  return value;
}

export function checkContact(contact: unknown): Required<NewContact> {
  const { name, phones, emails } = checkObject(contact, "contact");
  if (typeof name !== "string" || name.trim().length === 0) throw invalidArgs("name must be a non-empty string");
  return { name: name.trim(), phones: checkTexts(phones, "phones"), emails: checkTexts(emails, "emails") };
}

/** vCard 3.0, the version every contacts app reads. The name is one string, so N holds it whole as the given name. */
export const vcard = ({ name, phones, emails }: Required<NewContact>): string =>
  contentLines([
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:;${contentText(name)};;;`,
    `FN:${contentText(name)}`,
    ...phones.map((phone) => `TEL:${contentText(phone)}`),
    ...emails.map((email) => `EMAIL:${contentText(email)}`),
    "END:VCARD",
  ]);
