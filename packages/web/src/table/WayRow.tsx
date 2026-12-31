import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import './way-row.css';

/** One way to the table: what it is and what it takes, so nobody has to ask the GM. main: most players want this one. href: it leads to another page. */
type Props = { icon: ReactNode; title: string; note: string; main?: boolean };
export function WayRow({ icon, title, note, main, ...props }: Props & (({ href: string } & ComponentPropsWithoutRef<'a'>) | ({ href?: undefined } & ComponentPropsWithoutRef<'button'>))): ReactNode {
  const inside = <>{icon}<span><b>{title}</b><small>{note}</small></span></>, shared = { className: 'way-row', 'data-main': main || undefined };
  return props.href !== undefined ? <a {...props} {...shared}>{inside}</a> : <button type="button" {...props} {...shared}>{inside}</button>;
}
