---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan verify` warns of a plain `save()` that can lose a write, in a method you changed: one after a document method that checks a field before it writes it, or that makes a field's new value from its old one, as `order.process().save()` and `product.addStock(3).save()` do. When two requests run it at once, one of the two is lost. The line gives the call to write instead, `this.changeOrder(orderId, (order) => order.process())`. `akan quality scan` lists every such save of the workspace as `akan.save.lost-write`. Both only warn, so no check that passed fails by this update.
