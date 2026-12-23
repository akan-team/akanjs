/** A JSON answer that remembers its text, so what sends it need not read the body back to learn its size. */
export class JsonAnswer {
  //? Beside the response, not as a `Content-Length` on it: a wrapper that answers with another body copies the headers.
  static readonly #texts = new WeakMap<Response, string>();

  static of(value: unknown): Response {
    const text = JSON.stringify(value);
    //? `undefined` has no JSON, and `Response.json` refuses it with the error callers already know.
    if (text === undefined) return Response.json(value);
    return JsonAnswer.ofText(text);
  }

  static ofText(text: string): Response {
    //? The header `Response.json` sets.
    const response = new Response(text, { headers: { "content-type": "application/json;charset=utf-8" } });
    JsonAnswer.#texts.set(response, text);
    return response;
  }

  /** `undefined` once the body is read, or for a response made elsewhere. */
  static textOf(response: Response): string | undefined {
    return response.bodyUsed ? undefined : JsonAnswer.#texts.get(response);
  }
}
