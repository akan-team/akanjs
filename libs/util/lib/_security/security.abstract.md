# security Abstract
Signs and checks JWTs and makes refresh tokens. It opens no endpoint; server code calls it as a service.

## Rules
- An access token is signed with appName, environment, tokenType (`access`), sid and jti. It lives an hour by default
  (`accessTokenSeconds`), an OAuth token as long as `oauth.accessTokenSeconds` says, and a refresh token 30 days.
- `resolveJwt` checks a request's bearer token for its signature, appName and environment together, and reads the caller as
  anonymous when one of them is off.
- A refresh token is made as an opaque token and its hash, so that the hash is what gets stored.
- A token for one use (a signup token, say) is issued by `sign(message, { expiresIn, typ })` and checked by `verify` with the same
  `typ`. A token of another `typ` is refused with `unexpectedTokenType`.
