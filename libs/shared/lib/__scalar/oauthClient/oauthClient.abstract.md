# oauthClient Abstract
An application allowed to obtain tokens from this server's authorization endpoints, however it was registered.

## Rules
- A client is public (`none`) unless it was registered with a secret; only the secret's hash is ever held.
- `redirectUris` is the exact set an authorization request may name; a loopback URI matches any port.
- A dynamically registered client expires 90 days after its last token and is then re-registered by the client; a static
  one lives in configuration. One known by its metadata document is held for the document's cache lifetime, with a copy
  for the grants it holds.
