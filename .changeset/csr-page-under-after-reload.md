---
"akanjs": patch
---

A phone app's page under the current one is no longer blank during a swipe back when it has a route guard and is drawn afresh there: after iOS ended the web process and the page reloaded, or after its screen was released. It waited for guards that are asked only of the page in front. It now draws if those guards last let the same account in, and they are asked again once it is in front, as for any page coming back. The stack a tab keeps in `sessionStorage` holds a hash of that account for each entry, so a page drawn for an account that has since signed out stays blank until its guards answer.
