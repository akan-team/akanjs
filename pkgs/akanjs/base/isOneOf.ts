/** Whether `value` is one of `items`. `includes` alone takes nothing wider than an item, and narrows nothing. */
export const isOneOf = <Item>(items: readonly Item[], value: unknown): value is Item => items.includes(value as Item);
