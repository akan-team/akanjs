import { AkanError } from "akanjs/base";

export interface DuplicateKeyRefusal {
  model: string;
  /** The unique index as the database names it; unset for the id. */
  index?: string;
  /** What the index compares, `removedAt` left out; empty where no declaration builds the index any more. */
  fields: readonly string[];
}

/**
 * A write whose value another row holds already, refused by a unique index. It never carries the value, which may be a
 * `field.secret`; the caller is answered with the dictionary key and the field.
 */
export class DuplicateKeyError extends AkanError<"duplicateKey", { field: string }> {
  readonly model: string;
  readonly index?: string;
  readonly fields: readonly string[];

  constructor({ model, index, fields }: DuplicateKeyRefusal) {
    const field = fields.join(", ") || (index ?? "id");
    super("duplicateKey", `Another row of "${model}" has the same ${field}`, { statusCode: 409, data: { field } });
    this.model = model;
    this.index = index;
    this.fields = fields;
  }

  override get forwarded() {
    return true;
  }

  override toJSON() {
    return { error: "base.error.duplicate", code: this.code, statusCode: this.statusCode, data: this.data };
  }
}
