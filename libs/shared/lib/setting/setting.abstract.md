# setting Abstract
Holds the service's global settings in one active setting document.

## Rules
- The active setting is made with default values as the server starts, when no init has made one; once only, however many
  instances there are (`once`). A read writes nothing.
- `getActiveSetting` is readable without signing in (Public) and answers a `LightSetting` only: the shared fields, and the ones an
  app put on its own `LightSetting` (the lowest app version, say). Fields an app adds are merged into this lib's `Setting` class,
  so answering `Setting` would publish everything down to the app's prompts. App fields for signed-in screens go out through a
  query the app guards itself.
- Only an administrator reads and writes the whole setting (`get` and `cru` of the slice are `Admin`). The console gets just the
  id from `getActiveSetting` and opens it through the slice.
- The settings are used by shared rules such as who may sign up, and sign up again.
- The client store keeps no state of its own and follows the setting the signal answers.
