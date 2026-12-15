import { useState } from 'react';
import { Modal } from './Modal.tsx';

export function About() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="plain wide" onClick={() => setOpen(true)}>О программе</button>
    {open && <Modal title="О программе" close={() => setOpen(false)}>
      <p>Локальный игровой стол и лист персонажа для пятой редакции, правила 2014 года.</p>
      <p>Имена существ, типы и размеры переведены. Текст карточек на английском, типографика исправлена.
        Игровые характеристики выделены для расчётов. Материалы листа переведены и адаптированы.</p>
      <small lang="en" style={{ overflowWrap: 'anywhere' }}>This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.</small>
    </Modal>}
  </>;
}
