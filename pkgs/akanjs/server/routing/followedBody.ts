interface FollowedBodyOptions {
  /** Asked before each part, with the bytes sent so far: waits as long as the part has to, or says why it is cut there. */
  refusal?: (sentBytes: number) => Promise<string | null>;
  /** Nobody but Bun's server reads the body, so a part's memory is given back as the next one is asked for. */
  isOnlyServed?: boolean;
}

//? Left to the collector, the parts of 40 downloads that began at once took 140 MB more within half a second. Bun has
//? copied what it could not send by the time it asks for more.
const giveBack = (part: Uint8Array | null) => {
  if (part?.buffer instanceof ArrayBuffer && part.byteLength === part.buffer.byteLength) part.buffer.transfer(0);
};

/**
 * `body`, and one call of `ended` once nothing of it is left to send: read to its end, given up by the caller, or
 * failed, which is the only time `failure` is set. Who passes `ended` logs that failure.
 */
export const followedBody = (
  body: ReadableStream<Uint8Array>,
  ended: (failure?: { error: unknown }) => void,
  { refusal, isOnlyServed = false }: FollowedBodyOptions = {},
): ReadableStream<Uint8Array> => {
  const reader = body.getReader();
  let sentBytes = 0;
  let sent: Uint8Array | null = null;
  let isOver = false;
  const end = (failure?: { error: unknown }) => {
    if (isOver) return;
    isOver = true;
    ended(failure);
  };
  const cut = (controller: ReadableStreamDefaultController<Uint8Array>, error: unknown) => {
    end({ error });
    //? Either way the caller's connection is cut; given the error, Bun also prints it whole, past the logger.
    controller.error(undefined);
  };
  return new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        giveBack(sent);
        sent = null;
        const refused = (await refusal?.(sentBytes)) ?? null;
        if (isOver) return;
        if (refused !== null) {
          cut(controller, refused);
          return await reader.cancel().catch(() => undefined);
        }
        try {
          const { done, value } = await reader.read();
          if (!done) {
            sentBytes += value.byteLength;
            if (isOnlyServed) sent = value;
            return controller.enqueue(value);
          }
        } catch (error) {
          return cut(controller, error);
        }
        end();
        controller.close();
      },
      cancel: async (reason) => {
        end();
        await reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
};
