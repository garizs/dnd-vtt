import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { ru } from './ru.ts';

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onCancel={event => {
    // Escape in a picker must leave the underlying editor open.
    event.stopPropagation();
    event.preventDefault();
    close();
  }} aria-label={title}>
    <header><h2>{title}</h2><button type="button" className="icon" aria-label={ru.close} onClick={close}><X /></button></header>
    {children}
  </dialog>;
}
