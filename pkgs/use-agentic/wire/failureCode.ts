import { AkanError } from "akanjs/base";
import { FailureCode } from "akanjs/common";

export const isFailureCode = (value: unknown): value is string => FailureCode.is(value);

export const codeOfStatus = (status: number): string => AkanError.codeOfStatus(status);

//? Named as the stream names it. Security: a 401/403's key names the authorization structure, so only a kept error's
//? `code` outranks its status; only a generalized answer carries one.
export const codeOfAnswer = (status: number, body: unknown): string => {
  const fields = (typeof body === "object" && body !== null ? body : {}) as {
    code?: unknown;
    error?: unknown;
    message?: unknown;
  };
  const kept = FailureCode.isToken(fields.code) ? fields.code : undefined;
  if (status === 401 || status === 403) return kept ?? codeOfStatus(status);
  return [fields.error, fields.message, fields.code].find(FailureCode.isKey) ?? kept ?? codeOfStatus(status);
};

export const failureCodeOf = (value: unknown): string | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const { code, error } = value as { code?: unknown; error?: unknown };
  if (FailureCode.isKey(error)) return error;
  return FailureCode.isToken(code) ? code : undefined;
};
