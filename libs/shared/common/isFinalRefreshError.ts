//? A refresh token the server rotated away, revoked or let expire never works again, so retrying only spams it.
const finalRefreshError =
  /(revoked|expired|invalid)RefreshToken|refreshTokenReuseDetected|noRefreshToken|userRestricted|userNotActiv/;

export const isFinalRefreshError = (error: unknown) => error instanceof Error && finalRefreshError.test(error.message);
