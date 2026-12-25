# akanjs/dictionary

- Source: /references/akanjs/dictionary
- Mirror: /llms/pages/references/akanjs/dictionary.md
- Section: references
- Category: AkanJS Reference
- Priority: P0

## Headings

- akanjs/dictionary (#akanjs-dictionary)
- Dictionary Builders (#builders)
- Err (#Err)
- msg (#msg)
- Reading Text In Code (#lookup)
- Used By Generated Code (#generated)

## Content

### akanjs/dictionary

`akanjs/dictionary` gives every name a user reads its text in each language. A module writes one `*.dictionary.ts` with a builder from this entry; Akan merges them into the app's `lib/dict.ts`, whose helpers accept only keys that exist.

What It Exports

Export

- modelDictionary, scalarDictionary, serviceDictionary: Start the dictionary of a model, a scalar or a service.

- Err: An error whose message is a dictionary key.

- msg: Shows a toast by key.

- translate, DictionaryLookup, getDictionary, getAllDictionary: Read text outside a component, as in a mail or a push message.

- makeDictionary, makeTrans, registerModelTrans: What the generated `lib/dict.ts` is made of.

**Import `Err`, `msg` and `translate` from your app,** not from this entry, whose own know only the framework's keys: `../dict` in server files, `../useClient` in a store.

- The Dictionary File — A complete file, the key each stage writes, and the rules for wording.

- Service Dictionary — The dictionary of a module with no stored model.

- Error Handling — Throwing `Err`, showing it, and telling failures apart.

- usePage / msg / Err — Reading labels on screen with `l()`, and toasts in a store.

### Dictionary Builders

Each takes the languages first, as in `modelDictionary(["en", "ko"])`, and `["en"]` when left out. To extend a library's model, pass its dictionary after them. The stages each builder has:

Stage

model

scalar

service

- Labels, in this order

  - .of((t) => …): The name of the module itself.

  - .model<M>((t) => ({ … })): Every field.

  - .insight<I>((t) => ({ … })): Every insight field.

  - .query<F>((fn) => ({ … })): Every filter query, with its arguments.

  - .sort<F>((t) => ({ … })): Every sort order.

  - .enum<E>(name, (t) => ({ … })): Every value of one enum. Repeat it per enum.

  - .slice<S>((fn) => ({ … })): Every named slice.

  - .endpoint<E>((fn) => ({ … })): Every endpoint of your own.

- Plain text

  - .error({ … }): Messages of the module's `Err` keys.

  - .translate({ … }): Any other phrase of the module.

available

not available

Writing A Label

Call

- t([en, ko]): One label, with a text per language in the builder's order. — Example: `t(["Title", "제목"])`

- .desc([en, ko]): A longer explanation, read by form tooltips and the agent.

- fn([en, ko]).arg((t) => ({ … })): A label for something called with arguments, each labelled in `arg`.

`.error()` and `.translate()` take plain language tuples, without `t`.

**apps/koyo/lib/_weather/weather.dictionary.ts**

```typescript
import { serviceDictionary } from "akanjs/dictionary";

import type { WeatherEndpoint } from "./weather.signal";

export const dictionary = serviceDictionary(["en", "ko"])
  .endpoint<WeatherEndpoint>((fn) => ({
    forecast: fn(["Forecast", "예보"])
      .desc(["Reads tomorrow's weather for a city", "도시의 내일 날씨를 읽습니다"])
      .arg((t) => ({
        city: t(["City", "도시"]).desc(["City to look up", "조회할 도시"]),
      })),
  }))
  .error({
    noCity: ["There is no city called {city}.", "{city}라는 도시가 없습니다."],
  })
  .translate({
    refresh: ["Refresh", "새로고침"],
  });
```

### Err

`Err` carries a key across the wire, and the reader's side translates it. Its keys are those of every `.error()` stage.

Member

- new Err(key, data?): Status 400. `data` fills the `{name}` placeholders of the message. — Example: `throw new Err("ticket.error.tooMany", { limit: 5 });`

- Err.BadRequest, Err.Unauthorized, Err.Forbidden, Err.NotFound, Err.Conflict: The same with status 400, 401, 403, 404 or 409. — Example: `throw new Err.NotFound("ticket.error.noTicket");`

- Err.is(error, ...keys): Whether an error carries one of these keys. Use it, not `instanceof`, on what `fetch` threw. — Example: `if (Err.is(error, "ticket.error.tooMany")) setFull(true);`

- Err.fromJSON(payload): Rebuilds an error from its response body.

- error, statusCode, data: On the error itself: the key, the HTTP status and the values passed in.

### msg

`msg.info`, `success`, `error`, `warning` and `loading` show a toast in the browser: `msg.success(key, { key, duration, data })`. `duration` is in seconds, `data` fills the placeholders, and a toast replaces an earlier one with the same `key`. A call made while the page is still rendering shows nothing and logs a warning, so call it from an action or an event handler.

### Reading Text In Code

A component reads text with `l()` from `usePage()`. Elsewhere, where the language comes from a stored user or a request:

- translate(lang, key, data?): The text of a key. Falls back to the default language, then to the key itself.

- new DictionaryLookup(language?): Reads one language of the whole app, for code in a library that knows no app keys.

- .text(key), .language: Its text, `undefined` when there is none, and the language it settled on.

- getDictionary(lang), getAllDictionary(): The whole tree of one language, or of all.

### Used By Generated Code

`lib/dict.ts` calls these; an app does not. They are listed so that the file can be read.

- registerModelTrans, registerScalarTrans, registerServiceTrans: Tie one dictionary to its module's name and types.

- makeDictionary(...dictionaries): Merges the app's dictionaries with those of its libraries.

- makeTrans(dictionary): Makes `Err`, `msg`, `translate` and the rest, typed with every key.

- dictionary: The framework's own texts: `base`, `agent` and `agentTurn`.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Respect server/client subpath boundaries when importing Akan APIs.

