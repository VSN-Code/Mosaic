/**
 * Keys typed in the short moment between "start editing" and the editor actually having focus.
 * They are buffered here and replayed into the editor, so nothing the user types is lost.
 */
let buffer: string[] = [];

export const pushTypeahead = (key: string) => {
  buffer.push(key);
};

export const takeTypeahead = (): string[] => {
  const b = buffer;
  buffer = [];
  return b;
};

export const clearTypeahead = () => {
  buffer = [];
};
