import { msg } from './i18n.ts';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ImagePlus, Monitor, Pause, Replace } from 'lucide-react';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { portraitChoices } from '@vtt/shared/table/presentation.ts';
import { loadImage, Modal } from './Editor.tsx';
import { Library } from './Library.tsx';
import type { Send } from './connection.ts';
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
type ShowProps = { view: View; images: Map<string, string> };
type GMProps = ShowProps & { send: Send; disabled: boolean; selected?: Token; error: string };

export function GMShow({ view, images, send, disabled, selected, error }: GMProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [caption, setCaption] = useState('');
  const [loading, setLoading] = useState(false);
  const [fileError, setFileError] = useState(false);
  const request = useRef(0);
  const portraits = useMemo(() => open ? portraitChoices(view).filter(token => images.has(token.portrait)) : [],
    [open, view, images]);
  const source = draft?.source;
  const allowed = !source || ('current' in source ? source.current === view.presentation?.image
    : portraits.some(token => token.id === source.id && token.portrait === source.portrait));
  const ready = !!draft && allowed && !loading && !fileError && !disabled;
  const active = !!view.presentation;
  const action = active ? text.replace : view.curtain ? msg('Подготовить показ') : text.open;

  function choosePortrait(token: (typeof portraits)[number]) {
    const image = images.get(token.portrait);
    if (!image) return;
    request.current++;
    setLoading(false);
    setFileError(false);
    setDraft({ image, name: token.name, source: { id: token.id, portrait: token.portrait } });
  }

  function showEditor() {
    request.current++;
    setLoading(false);
    setFileError(false);
    setCaption('');
    setDraft(undefined);
    const portrait = portraitChoices(view).find(token => token.id === selected?.id && images.has(token.portrait));
    if (portrait) choosePortrait(portrait);
    else if (view.presentation) {
      const image = images.get(view.presentation.image);
      if (image) setDraft({ image, source: { current: view.presentation.image } });
      setCaption(view.presentation.caption);
    }
    setOpen(true);
  }

  function close() {
    request.current++;
    setOpen(false);
    setLoading(false);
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

  return <>
    <div className="show-control">
      <button type="button" data-testid="presentation-open" onClick={showEditor} disabled={disabled}
        title={msg('Сначала приватный просмотр портрета или изображения. Показ на ТВ приостановит ходы и движение.')}>
        {active ? <Replace /> : <ImagePlus />}{action}
      </button>
      {active && <button type="button" className="show-return" data-testid="presentation-clear" disabled={disabled}
        title={view.curtain ? msg('Убрать изображение за заставкой. Пауза сохранится.') : msg('Вернуть на ТВ карту и возобновить ход.')}
        onClick={() => send({ type: 'present', image: null, caption: '' })}><ArrowLeft />{text.back}</button>}
    </div>
    {open && <Modal title={text.title} close={close}>
      <form className="show-editor" data-testid="presentation-editor" onSubmit={submit}
        onKeyDown={event => event.stopPropagation()}>
        <div className="show-layout">
          <section className="show-preview-section">
            <small className="show-eyebrow"><Monitor />{text.preview}</small>
            <div className="show-preview" data-testid="presentation-preview">
              {draft && allowed ? <figure>
                <img src={draft.image} alt="" data-testid="presentation-preview-image" />
                {caption.trim() && <figcaption>{caption.trim()}</figcaption>}
              </figure> : <div className="show-empty"><ImagePlus /><span>{text.empty}</span></div>}
            </div>
            <p className="show-privacy">{text.privacy}</p>
          </section>
          <section className="show-settings">
            <Library kind="handout" disabled={disabled || loading}
              drafts={ready && draft ? () => [{
                kind: 'handout', image: draft.image, name: caption.trim() || draft.name || '', note: '',
              }] : undefined}
              choose={item => {
                if (item.kind === 'mob') return;
                request.current++;
                setFileError(false);
                setDraft({ image: item.image, name: item.name });
                setCaption('');
              }} />
            <label className="button upload"><ImagePlus />{loading ? text.loading : text.upload}
              <input type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled || loading}
                aria-label={text.upload} data-testid="presentation-file" onChange={event => {
                  const file = event.target.files?.[0];
                  if (file) void chooseFile(file);
                  event.target.value = '';
                }} />
            </label>
            <small>{text.formats}</small>
            <div className="show-portrait-section">
              <small>{text.portraits}</small>
              {portraits.length ? <div className="show-portraits" data-testid="presentation-portraits">
                {portraits.map(token => <button type="button" key={token.id} className="show-portrait"
                  disabled={disabled} aria-pressed={!!source && 'id' in source && source.id === token.id && allowed}
                  onClick={() => choosePortrait(token)}>
                  <img src={images.get(token.portrait)} alt="" /><span>{token.name}</span>
                </button>)}
              </div> : <p className="show-no-portraits">{text.noPortraits}</p>}
            </div>
            <label>{text.caption}<input value={caption} maxLength={80} autoComplete="off"
              placeholder={text.optional} data-testid="presentation-caption"
              onChange={event => setCaption(event.target.value)} />
              <small className="show-count">{caption.length}/80</small>
            </label>
          </section>
        </div>
        <p className="show-pause"><Pause />{view.curtain
          ? msg('Для показа нажмите «Открыть игрокам». Ходы и движение останутся на паузе до возврата карты.')
          : text.pauseNotice}</p>
        <div className="show-errors" aria-live="polite">
          {fileError && <small role="alert">{text.badImage}</small>}
          {!allowed && <small role="alert">{source && 'current' in source ? text.replaced : text.unavailable}</small>}
          {error && <small role="alert">{error}</small>}
        </div>
        <div className="show-actions">
          <button type="button" onClick={close}>{text.cancel}</button>
          <button type="submit" className="primary" disabled={!ready} data-testid="presentation-submit"
            title={ready ? text.pauseNotice : loading ? text.loading : text.empty}>
            <Monitor />{action}
          </button>
        </div>
      </form>
    </Modal>}
  </>;
}

export function DisplayShow({ view, images }: ShowProps) {
  const presentation = view.presentation;
  if (!presentation) return null;
  const image = images.get(presentation.image);
  return <main className="show-display" data-testid="presentation-display">
    <figure key={presentation.image + presentation.caption}>
      {image && <img src={image} alt="" data-testid="presentation-image" />}
      {presentation.caption && <figcaption data-testid="presentation-display-caption">{presentation.caption}</figcaption>}
    </figure>
  </main>;
}
