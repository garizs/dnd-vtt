import { msg } from './i18n.ts';
import { useState } from 'react';
import { Modal } from './Modal.tsx';

export function About() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="plain wide" onClick={() => setOpen(true)}>{msg('О программе')}</button>
    {open && <Modal title={msg("О программе")} close={() => setOpen(false)}>
      <p>{msg('Локальный игровой стол и лист персонажа для пятой редакции, правила 2014 года.')}</p>
      <p>{msg('Лист и бестиарий используют материалы SRD 5.1. Для игры мы уточнили перевод, согласовали термины и выделили характеристики для расчётов.')}</p>
      <p>{msg('Русский перевод бестиария основан на работе ')}
        <a href="https://rules.omnisgm.com/" target="_blank" rel="noopener noreferrer">OmnisGM</a>
        {' © 2026 Petr Radilov · '}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></p>
      <small lang="en" style={{ overflowWrap: 'anywhere' }}>This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.</small>
    </Modal>}
  </>;
}
