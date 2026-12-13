import { AkanError } from "akanjs/base";

export class RestRequestError extends AkanError<"requestFailed"> {}
