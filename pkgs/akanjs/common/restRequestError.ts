import { AkanError } from "akanjs/base";

export interface RestRefusal {
  method: string;
  /** Of the address, with its port. */
  host: string;
  /** What the outside service answered with, as `statusCode` is; a server that lets the error pass answers 502. */
  status: number;
  body: string;
}

export class RestRequestError extends AkanError<"requestFailed", RestRefusal> {}
