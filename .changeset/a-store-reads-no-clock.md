---
"@akanjs/devkit": patch
---

`bun lint` and `akan verify` warn of a store whose first state reads the clock or a random value, such as
`from: dayjs().subtract(7, "day")` (`no-clock-in-store-state`). A server makes that state once, so every visitor saw the
time the server was started. Write `null` as the first value and read the clock in an action, an effect or the component
that shows it.
