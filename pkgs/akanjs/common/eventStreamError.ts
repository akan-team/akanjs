import { AkanError } from "akanjs/base";

export class EventStreamError extends AkanError<"readerStalled"> {}
