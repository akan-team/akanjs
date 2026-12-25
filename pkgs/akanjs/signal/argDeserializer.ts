import { InputParser, InvalidInputError } from "akanjs/constant";
import { Err } from "akanjs/dictionary";
import { ArgItems } from "./argItems";
import type { ArgInfo } from "./endpointInfo";
import { isExceptionLike } from "./exception";

export const admitArgItems = (arg: ArgInfo, value: unknown) => {
  if (ArgItems.isOver(arg, value))
    throw new Err.BadRequest("base.error.tooManyItems", { name: arg.name, max: ArgItems.maxOf(arg) });
};

export const deserializeArg = (arg: ArgInfo, value: unknown) => {
  admitArgItems(arg, value);
  try {
    return InputParser.parse(arg.argRef, arg.arrDepth, value, {
      key: arg.name,
      nullable: arg.option?.nullable,
      enum: arg.enum,
    });
  } catch (error) {
    //? The parsers throw a plain `Error`, which `SignalFailure` would answer as a 500 for the caller's own input.
    if (isExceptionLike(error)) throw error;
    if (!(error instanceof InvalidInputError))
      throw new Err.BadRequest("base.error.invalidArgument", { name: arg.name });
    if (error.reason === "missing") throw new Err.BadRequest("base.error.requiredArgument", { name: error.path });
    throw new Err.BadRequest("base.error.invalidArgument", { name: error.path, expected: error.expected });
  }
};

export const admitUpload = (arg: ArgInfo, value: unknown) => {
  admitArgItems(arg, value);
  if (value === null || value === undefined) {
    if (arg.option?.nullable) return value;
    throw new Err.BadRequest("base.error.requiredArgument", { name: arg.name });
  }
  const files = arg.arrDepth && Array.isArray(value) ? value : [value];
  if (!files.every((file) => file instanceof Blob))
    throw new Err.BadRequest("base.error.invalidArgument", { name: arg.name, expected: "File" });
  return value;
};
