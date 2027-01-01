// Метки интерфейса для браузерных сценариев. Один список для экранов и проверок.
//
// Экран ставит data-testid={testId('prep-card')}, сценарий ищет getByTestId(testId('prep-card')).
// Метка называет, что это для человека, а не как оно выглядит: новый экран берёт прежнее имя,
// и сценарий продолжает его находить. Состояние живёт рядом в data-атрибуте, например data-page.
// Проверка spikes/server/scenario-rules.test.ts не пускает в сценарии классы и поиск по видимому тексту.
export const testIds = [
  // Карта и фигуры
  'figure-defeated', 'fog-shared', 'hero-emblem', 'map-default', 'map-grid', 'map-tile', 'map-tiles', 'portrait', 'relief-excluded', 'relief-ink',
  'relief-low-rim', 'sight-layer', 'signal-arrow', 'signal-label', 'signal-ping', 'signal-route', 'table-screen', 'terrain-difficult',
  'terrain-door-closed', 'terrain-door-open', 'terrain-door-secret', 'terrain-layer',
  // Перемещение
  'move-trail', 'movement-mode', 'player-route', 'route-arrow', 'route-available', 'route-beyond', 'route-stop',
  // Ход, очередь и конец боя
  'prompt', 'prompt-choice', 'prompt-pass', 'prompt-stake', 'wait-aside', 'wait-go-on', 'wait-panel',
  // Экран мастера
  'death-roll', 'death-status', 'figure-form', 'figure-form-color', 'figure-form-crop', 'figure-form-file', 'figure-form-name',
  'figure-form-picture', 'figure-form-reach', 'figure-form-save', 'figure-form-speed', 'figure-legend', 'guest-tools', 'health-amount',
  'health-apply', 'health-clear', 'health-clear-confirm', 'health-conflict', 'health-critical', 'health-current', 'health-dialog', 'health-error',
  'health-kind-damage', 'health-kind-heal', 'health-kind-temp', 'health-manual', 'health-max', 'health-preview', 'health-reload', 'health-temp',
  'health-undo', 'hero-fogged', 'hero-look', 'slots-button', 'slots-confirm', 'slots-dialog', 'slots-edit', 'slots-restore-all', 'slots-save',
  // Прицел, заклинания и броски
  'dice-advantage', 'dice-author', 'dice-details', 'dice-disadvantage', 'dice-display', 'dice-formula', 'dice-gm', 'dice-history', 'dice-normal',
  'dice-open', 'dice-physical', 'dice-public', 'dice-quick', 'dice-result', 'dice-secret', 'dice-submit', 'dice-total', 'dice-value',
  'roll-no-target', 'roll-target',
  // Приглашение, зал и связь
  'aside-back', 'aside-heroes', 'aside-open', 'entry', 'entry-hint', 'entry-open', 'entry-take', 'game-borrow', 'game-code',
  'game-file', 'game-import', 'game-join', 'game-offer', 'game-preview', 'game-quick-join', 'game-create', 'game-return', 'invite', 'invite-address',
  'invite-addresses', 'invite-code', 'invite-open', 'invite-qr', 'invite-toggle', 'link-note', 'link-notes', 'link-ok', 'link-status', 'lobby',
  'lobby-aside', 'lobby-assign', 'lobby-confirm', 'lobby-grant', 'lobby-home', 'lobby-new-hero', 'lobby-player', 'lobby-reseat',
  'lobby-result-download', 'lobby-results', 'lobby-revoke', 'lobby-reward', 'lobby-target', 'notice', 'notice-close', 'readiness', 'readiness-open',
  'readiness-qr', 'readiness-repeat', 'return-access', 'return-back', 'return-choice', 'return-code', 'return-confirm', 'return-free', 'return-name',
  'return-owner', 'reward-confirm', 'reward-gp', 'rtt-count', 'rtt-median', 'rtt-p95', 'rtt-result', 'rtt-start',
  // Лист за столом
  'own-effects', 'player-link', 'player-next', 'player-now', 'player-option-alerts', 'player-option-tone', 'player-option-wake', 'player-screen',
  'player-signals', 'sheet-at-home', 'sheet-to-list', 'sheet-to-seat', 'sheet-waiting', 'sheet-access-ended', 'sheet-access-ok', 'sheet-address',
  'sheet-address-hint', 'sheet-banner', 'sheet-camera', 'sheet-away', 'sheet-cancel', 'sheet-close-session', 'sheet-closed', 'sheet-code',
  'sheet-color', 'sheet-disconnect', 'sheet-enter', 'sheet-enter-campaign', 'sheet-exit', 'sheet-hero-name', 'sheet-join', 'sheet-landing',
  'sheet-nickname', 'sheet-stuck', 'sheet-other-hero', 'sheet-profile', 'sheet-profile-hp', 'sheet-profile-initiative', 'sheet-roll',
  'sheet-roll-formula', 'sheet-roll-input', 'sheet-roll-extra', 'sheet-roll-mode', 'sheet-roll-physical', 'sheet-roll-private', 'sheet-roll-public',
  'sheet-roll-sign', 'sheet-roll-title', 'sheet-roll-sum', 'sheet-scan', 'sheet-scan-dialog', 'sheet-scan-stop', 'sheet-score-enter',
  'sheet-session', 'sheet-session-title', 'sheet-show-map', 'sheet-take', 'spend-inspiration',
  // Локации, карта и её разметка
  'mark-aim', 'mark-apply', 'mark-cancel', 'mark-confirm-delete', 'mark-delete', 'mark-editor', 'mark-kind-cache', 'mark-kind-door',
  'mark-kind-exit', 'mark-kind-note', 'mark-kind-trap', 'mark-label', 'mark-note', 'mark-open', 'mark-revealed', 'relief-trial',
  'ruler-draft', 'soundtrack', 'soundtrack-resume', 'soundtrack-stop',
  // Кампания, бестиарий и библиотека
  'campaign-back', 'campaign-confirm', 'campaign-create', 'campaign-edit', 'campaign-export', 'campaign-folder',
  'campaign-found', 'campaign-import', 'campaign-name', 'campaign-repair', 'campaign-rules', 'campaign-save', 'campaign-select', 'campaign-status',
  'library-cancel', 'library-confirm', 'library-create', 'library-delete', 'library-form', 'library-name', 'library-note', 'library-open',
  'library-picker', 'library-recent', 'library-row', 'library-save', 'library-search', 'library-section', 'library-status', 'library-use',
  // Сохранения
  'saves-apart', 'saves-confirm', 'saves-delete', 'saves-hero', 'saves-limit', 'saves-name', 'saves-now', 'saves-offer', 'saves-open',
  'saves-return', 'saves-row', 'saves-second', 'saves-status', 'saves-steps', 'saves-window',
  // Показ и ТВ
  'broadcast-mini-frame', 'broadcast-mini-screen', 'broadcast-preview-content', 'broadcast-preview-frame', 'broadcast-preview-screen',
  'display-hero', 'display-lobby', 'intermission', 'presentation-caption', 'presentation-display', 'presentation-display-caption',
  'presentation-editor', 'presentation-file', 'presentation-image', 'presentation-portraits', 'presentation-preview', 'presentation-preview-image',
  'presentation-submit',
  // Боевые экраны: мастер, ТВ, телефон и общее поле
  'next-field', 'next-gm', 'next-phone', 'next-tv',
  // Подготовка: дверь, окно, поиск и карточка бестиария
  'prep-card', 'prep-close', 'prep-derive', 'prep-difficulty', 'prep-editor', 'prep-eyes', 'prep-figure-menu', 'prep-gone', 'prep-line', 'prep-mob',
  'prep-mob-danger', 'prep-mob-editor', 'prep-mob-file', 'prep-mob-line', 'prep-mob-stuck', 'prep-mob-sure', 'prep-new-mob', 'prep-trial',
  'prep-try', 'prep-new-scene', 'prep-open', 'prep-places', 'prep-renew', 'prep-scene', 'prep-screen', 'prep-spells', 'prep-search', 'prep-waves',
  // Любое окно и пробная страница компонентов
  'dialog-close', 'ui-probe', 'ui-probe-open',
] as const;

type Numbered = 'slots-count' | 'slots-limit' | 'slots-restore' | 'slots-spend';
/** Метка из списка либо с номером: ячейка уровня, пометка мастера на клетке. */
export type TestId = typeof testIds[number] | `${Numbered}-${number}` | `mark-${string}`;
/** Часть метки после общего начала, для коротких помощников в сценариях. */
export type TestIdTail<P extends string> = TestId extends infer L ? L extends `${P}-${infer T}` ? T : never : never;

/** Имя сверяет TypeScript: метки вне списка не существует. */
export function testId<T extends TestId>(name: T): T { return name; }
