---
"akanjs": patch
---

A store selection (`st.use.<key>()`, and `sel(selector, equals)` with its own `equals`) hands React the same reference
while `equals` holds, so a selector that builds a new object or array no longer trips React's "The result of
getSnapshot should be cached" warning or re-renders without end. Each selection subscribes once, rather than
unsubscribing and subscribing again on every render. A selector that throws now reaches the component's error
boundary instead of throwing out of the store's notify loop.
