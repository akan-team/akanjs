//? Where a page leaves its push buttons for the service worker, and what it asks the worker with. The generated worker
//? and the page must spell both the same, and a worker without them answers nothing.
export const pushButtonsPlace = {
  cache: "akan-push-buttons",
  path: "/__akan_push_buttons__",
  message: "akan-push-buttons",
} as const;
