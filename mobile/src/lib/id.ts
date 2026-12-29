/** Unique enough to key rows on one phone. Not used for anything secret. */
export const newId = (): string =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
