//? Where a page leaves its push buttons for the service worker, and what it asks the worker with. The generated worker
//? and the page must spell both the same, and a worker without them answers nothing.
export const pushButtonsPlace = {
  cache: "akan-push-buttons",
  path: "/__akan_push_buttons__",
  answersPath: "/__akan_push_answers__",
  message: "akan-push-buttons",
  /** The key of a push's data that holds what lets this device answer it. */
  ticket: "akan.ticket",
} as const;
