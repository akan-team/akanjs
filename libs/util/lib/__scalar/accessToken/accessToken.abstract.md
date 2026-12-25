# accessToken Abstract
Holds the access JWT for a client, a refresh token where there is one, and when it expires.

## Rules
- jwt is always there.
- refreshToken is there only in an answer the session is renewed from.
- expiresAt tells the client when the access token ends.
