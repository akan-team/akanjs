import { AkanError } from "akanjs/base";

export interface ValueTooLongRefusal {
  model: string;
  /** The index as the database names it; unset where Postgres does not say which one. */
  index?: string;
  /** The texts of that index nothing keeps short, or of every index where it is unset. */
  fields: readonly string[];
}

/**
 * A write whose text is longer than Postgres takes in an index: about 2,600 bytes, after compression. SQLite has no such
 * limit. It never carries the value; the caller is answered with the dictionary key and the field.
 */
export class ValueTooLongError extends AkanError<"valueTooLong", { field: string }> {
  readonly model: string;
  readonly index?: string;
  readonly fields: readonly string[];

  constructor({ model, index, fields }: ValueTooLongRefusal, options?: { cause?: unknown }) {
    const field = fields.join(", ") || (index ?? model);
    const text = `A value of ${field} in "${model}" is longer than Postgres takes in an index, about 2,600 bytes`;
    super("valueTooLong", text, { statusCode: 400, data: { field }, cause: options?.cause });
    this.model = model;
    this.index = index;
    this.fields = fields;
  }

  override get forwarded() {
    return true;
  }

  override toJSON() {
    return { error: "base.error.tooLong", code: this.code, statusCode: this.statusCode, data: this.data };
  }
}
