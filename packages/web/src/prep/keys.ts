const fields = 'input, textarea, select, [contenteditable], [role="textbox"]';
/** An input as well, but nothing is typed into it: a slider lives by the arrows, the choice of a file by Enter and Space. */
const wordless: ReadonlySet<string> = new Set(['range', 'file']);

/** Whether letters, Ctrl+Z and Esc belong to the field they are pressed in. */
export function typing(target?: Element): boolean {
  const field = target?.closest<HTMLInputElement>(fields);
  return !!field && !(field.localName === 'input' && wordless.has(field.type));
}
