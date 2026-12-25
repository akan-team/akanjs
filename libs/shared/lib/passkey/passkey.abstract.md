# passkey Abstract
Owns the passkeys a member signs in with: adding one, signing in with it, and taking it away.

## Rules
- Off until `security.passkey.rpId` is set, a bare domain or the server does not start. While off, nothing is offered, accepted or mailed, and no sign-in or new password reads this table; a member who leaves and an account that is moved still take their passkeys away.
- A member who leaves, or whom an administrator removes, takes the passkeys along, and a sign-in looks for the living member besides, so none signs in from that moment on, as the password does not. A removal has no way back, so nothing opens them again. The rows stay, closed, as the member's own does; with `leave.purgeAfterDays` the user module's cron deletes them within the hour, those removed earlier too.
- A passkey stands beside another way in, never alone: an account without an account id or a phone cannot add one, so the last passkey can always be removed.
- Adding and removing one's own asks for a sign-in of the last ten minutes or the password, and an attempt to add ends only in the session it began in. A session an administrator opened as the member adds, renames and removes none.
- An administrator sees and removes a member's passkeys in the console, and cannot add one or sign in with one.
- An administrator who changes the address or number an account has removes its passkeys in the same transaction: the account may be another person's. The address confirmed before the move is told. An account given to another person loses them with a first number or address as well.
- A new password removes none, whoever sets it; a mail names those that still sign in. It goes to the confirmed address and to the one the reset used, which the code for the reset confirms as the one for a sign-up does.
