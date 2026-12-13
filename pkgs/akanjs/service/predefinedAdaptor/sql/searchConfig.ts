import {
  DEFAULT_SEARCH_MAX_LENGTH,
  DEFAULT_SEARCH_MAX_TERMS,
  DEFAULT_TOKENIZER,
  parseSearchEnabled,
} from "../searchIndex";
import type { SearchConfig, SqliteEnv } from "./types";

export const searchConfigOf = (env: SqliteEnv): Required<SearchConfig> => ({
  enabled: env.database?.search?.enabled ?? parseSearchEnabled(process.env.AKAN_SEARCH_ENABLED),
  tokenizer: env.database?.search?.tokenizer ?? process.env.AKAN_SEARCH_TOKENIZER ?? DEFAULT_TOKENIZER,
  maxTerms: env.database?.search?.maxTerms ?? DEFAULT_SEARCH_MAX_TERMS,
  maxLength: env.database?.search?.maxLength ?? DEFAULT_SEARCH_MAX_LENGTH,
});
