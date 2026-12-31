import { TextAreaField, TextField } from '@garizs/dnd-ui/Fields';
import { useLayoutEffect, useRef, useState } from 'react';

/** A field that is saved as a whole: one edit for one text, however long it was being typed. It goes when the field is left, whatever has taken it away.
 * wrong: why this text cannot be saved. It stays in the field until it is put right. */
export function Typed({ label, value, max, area, placeholder, wrong, onSave, ...props }: {
  label: string; value: string; max: number; area?: boolean; placeholder?: string; wrong?(text: string): string | undefined; onSave(text: string): void; [data: `data-${string}`]: string;
}) {
  const [text, type] = useState<string>(), now = text ?? value, error = text === undefined ? undefined : wrong?.(text);
  const save = useRef(() => {});
  save.current = () => {
    if (text === undefined || error) return;
    if (text.trim() !== value) onSave(text.trim());
    type(undefined);
  };
  useLayoutEffect(() => () => save.current(), []);
  const field = { ...props, label, value: now, maxLength: max, placeholder, error, onValueChange: type, onBlur: () => save.current() };
  return area ? <TextAreaField {...field} rows={5} /> : <TextField {...field} autoComplete="off" onKeyDown={event => { if (event.key === 'Enter') save.current(); }} />;
}
