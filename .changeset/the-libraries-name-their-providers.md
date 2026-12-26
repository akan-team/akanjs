---
"akanjs": patch
---

The metrics and the trace say how the providers behind `util` and `shared` answer, with no code of yours. Text messages,
mail, Discord, GitHub, the object storage, CloudFront and push run through `outsideCall` as `sms`, `mail`, `discord`,
`github`, `storage`, `cloudfront`, `apns` and `fcm`, and a sign-in goes by its provider: `google`, `apple`, `kakao`.

A query such as `rate(akan_outside_calls_total{service="sms",outcome=~"failed|timeout"}[5m])` tells a provider that refuses
or stays silent from a fault of your own. Watch its share of all calls: a wrong phone number or a sign-in code used twice is
refused too, and counts as `failed`. An answer about one thing counts as `ok`: a phone that uninstalled the app, a file or a
repository that is not there. An upload whose sender went away is `cancelled`. A call that is not made, in a preview or a
signal test, is not counted.

Nothing else changes: the same requests go out, with the limits and the errors they had.
