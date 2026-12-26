const message = "The app switched to another server.";

/** Why a request still out to the server the app left was abandoned. */
export const serverSwitched = () => new DOMException(message, "AbortError");

export const isServerSwitched = (error: unknown) =>
  error instanceof DOMException && error.name === "AbortError" && error.message === message;
