import { useEffect, type ComponentProps } from 'react';

// Unavailable tools stay in the tab order so their reason can be read. This
// button never submits a form, including when a keyboard activates it.
export function ToolButton({ disabled, onClick, ...props }: Omit<ComponentProps<'button'>, 'type'>) {
  return <button {...props} type="button" aria-disabled={disabled || undefined}
    onClick={disabled ? undefined : onClick} />;
}

// One tooltip for the whole GM window, including nested native dialogs. Mouse
// clicks and taps keep their usual meaning. A long touch only reads the hint.
export function GMHints() {
  useEffect(() => {
    const node = document.createElement('div');
    node.className = 'gm-hint';
    node.role = 'tooltip';
    node.id = 'gm-hint';
    let owner: HTMLElement | undefined;
    let timer = 0;
    let held: HTMLElement | undefined;
    let touch = false;
    function hide() {
      window.clearTimeout(timer);
      if (owner?.getAttribute('aria-describedby') === node.id) owner.removeAttribute('aria-describedby');
      node.remove();
      owner = undefined;
    }
    function tool(event: Event) {
      return event.target instanceof Element && !event.target.closest('.board, .terrain-aim')
        ? event.target.closest<HTMLElement>('button, a.button, .button.upload, summary[data-hint]')
        : null;
    }
    function show(target: HTMLElement) {
      const hint = target.dataset.hint || target.title || target.getAttribute('aria-label');
      if (!target.isConnected || !hint || !target.getClientRects().length) return;
      owner = target;
      node.textContent = hint;
      if (!target.hasAttribute('aria-describedby')) target.setAttribute('aria-describedby', node.id);
      (target.closest('dialog') ?? document.body).append(node);
      const r = target.getBoundingClientRect();
      const left = Math.min(innerWidth - node.offsetWidth - 8, Math.max(8, r.x + (r.width - node.offsetWidth) / 2));
      node.style.left = left + 'px';
      node.style.top = (r.bottom + node.offsetHeight + 14 > innerHeight ? r.top - node.offsetHeight - 6 : r.bottom + 6) + 'px';
    }
    function over(event: PointerEvent) {
      if (event.pointerType !== 'mouse' || event.buttons) return;
      const target = tool(event);
      if (target && target !== owner) {
        hide();
        timer = window.setTimeout(() => show(target), 400);
      }
    }
    function out(event: PointerEvent) {
      if (event.pointerType !== 'mouse') return;
      const target = tool(event);
      if (target && !(event.relatedTarget instanceof Node && target.contains(event.relatedTarget))) hide();
    }
    function focus(event: FocusEvent) {
      if (touch) return;
      hide();
      const target = tool(event);
      if (target && event.target instanceof Element && event.target.matches(':focus-visible')) show(target);
    }
    function down(event: PointerEvent) {
      hide();
      held = undefined;
      touch = event.pointerType === 'touch';
      const target = tool(event);
      if (!touch || !target) return;
      if (target.matches(':disabled, [aria-disabled=true], .upload:has(input:disabled)')) show(target);
      else timer = window.setTimeout(() => { show(target); held = owner; }, 470);
    }
    function up() {
      window.clearTimeout(timer);
      if (touch && owner) timer = window.setTimeout(hide, 4000);
    }
    function click(event: MouseEvent) {
      if (held && tool(event) === held && event.detail) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      held = undefined;
      touch = false;
    }
    function key(event: KeyboardEvent) {
      touch = false;
      held = undefined;
      if (event.key === 'Escape') hide();
    }
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    document.addEventListener('pointerover', over, options);
    document.addEventListener('pointerout', out, options);
    document.addEventListener('pointerdown', down, options);
    document.addEventListener('pointerup', up, options);
    document.addEventListener('pointercancel', hide, options);
    document.addEventListener('click', click, options);
    document.addEventListener('focusin', focus, options);
    document.addEventListener('focusout', () => { if (!touch) hide(); }, options);
    document.addEventListener('keydown', key, options);
    document.addEventListener('scroll', hide, options);
    window.addEventListener('resize', hide, options);
    return () => { controller.abort(); hide(); };
  }, []);
  return null;
}
