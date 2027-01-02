/**
 * Beside the declared search arguments of a live list: the fields that are its reader's own, asked for by name in the
 * rows of these ids, in place of its page. A server older than it reads the declared arguments alone and answers that.
 */
export const ownFieldsKey = "$own";
export const ownRowsKey = "$rows";
/** One address holds these, and a page that is told of more rows at once reads its list. */
export const mostOwnRows = 50;
