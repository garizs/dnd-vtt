import { msg } from './i18n.ts';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Button } from '@garizs/dnd-ui/Button';
import { TextField } from '@garizs/dnd-ui/Fields';
import { TableWindow } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { portraitChoices } from '@vtt/shared/table/presentation.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { loadImage } from './Editor.tsx';
import { Library } from './Library.tsx';
import type { Send } from './connection.ts';
import { GmUi } from './Ui.tsx';
import './presentation.css';

const text = {
  open: msg('Показать на ТВ'),
  replace: msg('Заменить показ'),
  back: msg('Вернуть карту'),
  title: msg('Показать на ТВ · портрет или изображение'),
  preview: msg('Предпросмотр · видит только мастер'),
  empty: msg('Выберите изображение'),
  upload: msg('Загрузить изображение'),
  formats: msg('JPG, PNG или WebP · до 20 МБ. Изображение целиком, без обрезки.'),
  portraits: msg('Портрет видимого участника'),
  noPortraits: msg('У видимых участников пока нет портретов.'),
  caption: msg('Публичная подпись'),
  optional: msg('Необязательно · до 80 символов'),
  privacy: msg('Выберите портрет видимого участника или загрузите письмо, улику, рисунок. Зрители увидят только изображение и публичную подпись.'),
  pauseNotice: msg('Пока на ТВ изображение, ходы и движение на паузе. Вернуть карту можно одной кнопкой.'),
  badImage: msg('Не удалось открыть изображение. Выберите JPG, PNG или WebP до 20 МБ.'),
  unavailable: msg('Этот портрет больше недоступен для показа. Выберите другое изображение.'),
  replaced: msg('Показ на ТВ изменился. Откройте его заново или выберите другое изображение.'),
  loading: msg('Готовим изображение…'),
  cancel: msg('Отмена'),
};

const imageLimit = 3_500_000;

// Keep the complete image and cap both decoded dimensions and the command payload.
function forTV(image: HTMLImageElement): string {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context || !image.naturalWidth || !image.naturalHeight) throw Error();
  let scale = Math.min(1, 1920 / image.naturalWidth, 1920 / image.naturalHeight);
  for (let resize = 0; resize < 5; resize++) {
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    context.fillStyle = '#101819';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [.9, .8, .68, .54]) {
      const result = canvas.toDataURL('image/jpeg', quality);
      if (result.startsWith('data:image/jpeg;base64,') && result.length <= imageLimit) return result;
    }
    scale *= .75;
  }
  throw Error();
}

type Draft = { image: string; name?: string; source?: { id: string; portrait: string } | { current: string } };
type ShowProps = { view: View; images: ReadonlyMap<string, string> };
type GMProps = ShowProps & { send: Send; disabled: boolean; selected?: Token; error: string };

/** What the press that opens the window says, in the menu «Показ». */
export const showWord = (view: View) => view.presentation ? text.replace : view.curtain ? msg('Подготовить показ') : text.open;
export const backWord = text.back;
export const mapBack = { type: 'present', image: null, caption: '' } as const;

/** A picture for the television: a portrait, a handout or a file. Begins with what is shown now, or with whoever is chosen. Lives inside GmUi. */
export function ShowWindow({ view, images, send, disabled, selected, error, onClose }: GMProps & { onClose(): void }) {
  const portraits = useMemo(() => portraitChoices(view).filter(token => images.has(token.portrait)), [view, images]);
  const [first] = useState((): { draft?: Draft; caption: string } => {
    const token = portraits.find(token => token.id === selected?.id), now = view.presentation;
    if (token) return { draft: ofToken(token), caption: '' };
    const image = now && images.get(now.image);
    return { draft: image ? { image, source: { current: now!.image } } : undefined, caption: now?.caption ?? '' };
  });
  const [draft, setDraft] = useState(first.draft), [caption, setCaption] = useState(first.caption);
  const [loading, setLoading] = useState(false);
  const [fileError, setFileError] = useState(false);
  const request = useRef(0);
  const source = draft?.source;
  const allowed = !source || ('current' in source ? source.current === view.presentation?.image
    : portraits.some(token => token.id === source.id && token.portrait === source.portrait));
  const ready = !!draft && allowed && !loading && !fileError && !disabled;
  const action = showWord(view);

  function ofToken({ id, name, portrait }: (typeof portraits)[number]): Draft {
    return { image: images.get(portrait)!, name, source: { id, portrait } };
  }

  function choosePortrait(token: (typeof portraits)[number]) {
    request.current++;
    setLoading(false);
    setFileError(false);
    setDraft(ofToken(token));
  }

  function close() {
    request.current++;
    onClose();
  }

  async function chooseFile(file: File) {
    const current = ++request.current;
    setLoading(true);
    setFileError(false);
    try {
      const image = forTV(await loadImage(file));
      if (current === request.current) setDraft({ image, name: file.name.replace(/\.[^.]+$/, '').slice(0, 80) });
    } catch {
      if (current === request.current) setFileError(true);
    } finally {
      if (current === request.current) setLoading(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || !draft) return;
    send({ type: 'present', image: draft.source ?? draft.image, caption: caption.trim() }, close);
  }

  return <TableWindow open wide title={text.title} onClose={close}>
    <form className="show-editor" data-testid={testId('presentation-editor')} onSubmit={submit}>
      <div className="show-layout">
        <section className="show-preview-section">
          <small className="show-eyebrow"><Sign id="tv" size={16} />{text.preview}</small>
          <div className="show-preview" data-testid={testId('presentation-preview')}>
            {draft && allowed ? <figure>
              <img src={draft.image} alt="" data-testid={testId('presentation-preview-image')} />
              {caption.trim() && <figcaption>{caption.trim()}</figcaption>}
            </figure> : <div className="show-empty"><Sign id="photo" size={32} /><span>{text.empty}</span></div>}
          </div>
          <p className="show-privacy">{text.privacy}</p>
        </section>
        <section className="show-settings">
          <Library disabled={disabled || loading}
            draft={ready && draft ? () => ({
              kind: 'handout', image: draft.image, name: caption.trim() || draft.name || '', note: '',
            }) : undefined}
            choose={item => {
              request.current++;
              setLoading(false);
              setFileError(false);
              setDraft({ image: item.image, name: item.name });
              setCaption('');
            }} />
          <label className="gm-file" data-disabled={disabled || loading || undefined}><Sign id="photo" size={18} />{loading ? text.loading : text.upload}
            <input type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled || loading}
              aria-label={text.upload} data-testid={testId('presentation-file')} onChange={event => {
                const file = event.target.files?.[0];
                if (file) void chooseFile(file);
                event.target.value = '';
              }} />
          </label>
          <small>{text.formats}</small>
          <div className="show-portrait-section">
            <small>{text.portraits}</small>
            {portraits.length ? <div className="show-portraits" data-testid={testId('presentation-portraits')}>
              {portraits.map(token => <Button key={token.id} className="show-portrait"
                disabled={disabled} pressed={!!source && 'id' in source && source.id === token.id && allowed}
                onClick={() => choosePortrait(token)}>
                <img src={images.get(token.portrait)} alt="" /><span>{token.name}</span>
              </Button>)}
            </div> : <p className="show-no-portraits">{text.noPortraits}</p>}
          </div>
          <TextField label={text.caption} value={caption} maxLength={80} autoComplete="off" placeholder={text.optional}
            data-testid={testId('presentation-caption')} onValueChange={setCaption} help={<span className="show-count" aria-hidden="true">{caption.length}/80</span>} />
        </section>
      </div>
      <p className="show-pause"><Sign id="info" size={17} />{view.curtain
        ? msg('Чтобы игроки увидели картинку, уберите заставку. Ходы и движение останутся на паузе до возврата карты.')
        : text.pauseNotice}</p>
      <div className="show-errors" aria-live="polite">
        {fileError && <small role="alert">{text.badImage}</small>}
        {!allowed && <small role="alert">{source && 'current' in source ? text.replaced : text.unavailable}</small>}
        {error && <small role="alert">{error}</small>}
      </div>
      <div className="show-actions">
        <Button onClick={close}>{text.cancel}</Button>
        <Button type="submit" variant="primary" disabled={!ready} data-testid={testId('presentation-submit')}>{action}</Button>
      </div>
    </form>
  </TableWindow>;
}

export function DisplayShow({ view, images }: ShowProps) {
  const presentation = view.presentation;
  if (!presentation) return null;
  const image = images.get(presentation.image);
  return <main className="show-display" data-testid={testId('presentation-display')}>
    <GmUi screen="tv" className="show-frame">
      <figure key={presentation.image + presentation.caption}>
        {image && <img src={image} alt="" data-testid={testId('presentation-image')} />}
        {presentation.caption && <figcaption><b data-testid={testId('presentation-display-caption')}>{presentation.caption}</b></figcaption>}
      </figure>
    </GmUi>
  </main>;
}
