import { AkanError } from "akanjs/base";

export interface RestRefusal {
  /** What the outside service answered with; the error's own `statusCode` is 502. */
  status: number;
  body: string;
}

export class RestRequestError extends AkanError<"requestFailed", RestRefusal> {}
