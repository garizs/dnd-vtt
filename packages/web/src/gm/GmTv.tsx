import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { useMemo, useState } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { Pictures } from '../table/battle-model.ts';
import { PreviewFrame } from '../table/PreviewFrame.tsx';
import { DisplayLobby, Intermission, pauseOf } from '../table/DisplayLobby.tsx';
import { msg } from '../table/i18n.ts';
import { LinkNotes } from '../table/LinkNotes.tsx';
import { DisplayShow } from '../table/Presentation.tsx';
import { TvScreen } from '../tv/TvScreen.tsx';
import { useScreenKeys } from './keys.ts';
import { onTv } from './show.ts';
import { LargeTv, ShowMenu, type ShowProps } from './ShowMenu.tsx';

/** One frame of the television, as the group would see it. */
export function TvFrame({ frame, images }: { frame: View; images: Pictures }) {
  return <>
    {frame.presentation ? <DisplayShow view={frame} images={images} />
      : <TvScreen key={frame.locationId} view={frame} images={images} invite={frame.invite && <DisplayLobby view={frame} images={images} />} />}
    <LinkNotes view={frame} tv />
  </>;
}

/** What the group sees on the television now, the very same frame, and the menu «Показ» under it. Closed, the frame is not drawn at all. */
export function GmTv(props: ShowProps) {
  const { view, images } = props, [open, setOpen] = useState(true), [large, enlarge] = useState(false), frame = view.live ?? view.preview;
  useScreenKeys(event => {
    if (event.code !== 'KeyV' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !frame) return;
    event.preventDefault();
    enlarge(true);
  });
  // The mouse over the map draws the screen of the GM again and again. The television has nothing new to show then.
  const now = useMemo(() => view.curtain ? <Intermission view={pauseOf(view)} images={images} /> : frame && <TvFrame frame={frame} images={images} />, [view, images]);
  if (!frame) return null;
  // Behind the curtain, or while the players are elsewhere, there is a frame nobody sees yet.
  const draft = (view.live || view.curtain) && view.preview;
  return <section className="gm-tv" data-part="tv" data-open={open || undefined} aria-label={msg('Кадр ТВ')}>
    {/* Only one of the two frames runs at a time. */}
    {open && !large && <PreviewFrame mini>{now}</PreviewFrame>}
    <div className="gm-tv-bar">
      <ShowMenu {...props} onLarge={() => enlarge(true)} />
      <ToolButton className="gm-tv-switch" data-part="tv-switch" sign="tv" signSize={17} pressed={open} hint={open ? msg('Свернуть кадр ТВ') : msg('Что видно на ТВ')} onClick={() => setOpen(!open)} />
    </div>
    {large && <LargeTv title={onTv(view)} now={<PreviewFrame>{now}</PreviewFrame>} draft={draft && <PreviewFrame key="draft"><TvFrame frame={draft} images={images} /></PreviewFrame>} onClose={() => enlarge(false)} />}
  </section>;
}
