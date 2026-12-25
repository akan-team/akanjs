import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { printable } from "./log.ts";
import type { License } from "./maven.ts";
import { packageAddress } from "./swift-needs.ts";

const KNOWN: [RegExp, string][] = [
  [/Apache License,?\s+Version 2\.0/i, "Apache-2.0"],
  [/Permission is hereby granted, free of charge/i, "MIT"],
  [/Mozilla Public License,?\s+v(ersion|\.)? ?2\.0/i, "MPL-2.0"],
  [/Redistribution and use in source and binary forms[\s\S]+Neither the name/i, "BSD-3-Clause"],
  [/Redistribution and use in source and binary forms/i, "BSD-2-Clause"],
  [/Permission to use, copy, modify, and(\/or)? distribute this software/i, "ISC"],
];

/** The short name of a licence most people know, or else the first line that says more than whose it is. */
export function licenseName(text: string): string {
  const known = KNOWN.find(([words]) => words.test(text))?.[1];
  const lines = text.split("\n").flatMap((line) => line.trim().replace(/^#+\s*/, "") || []);
  return known ?? printable(lines.find((line) => !/^copyright\b/i.test(line)) ?? lines[0] ?? "").slice(0, 80);
}

export const isLicenseFile = (name: string) => /^(licen[cs]e|copying)([-.][\w.-]*)?$/i.test(name);

/** The licence of a checked-out repository, with the address of that very commit's file where the host has one. */
export function licenseIn(checkout: string, repository: string, revision: string): License | null {
  const file = readdirSync(checkout).sort().find(isLicenseFile);
  if (!file) return null;
  const address = packageAddress(repository);
  const url = address.startsWith("https://github.com/") ? `${address}/blob/${revision}/${file}` : address;
  return { name: licenseName(readFileSync(join(checkout, file), "utf8")), url };
}
