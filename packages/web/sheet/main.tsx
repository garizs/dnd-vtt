import { msg } from '../src/table/i18n.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from '@sheet/App';
import { useStore } from '@sheet/state/store';
import '@sheet/styles.css';
import { SessionProvider } from './Session.tsx';

// Keep the open session alive until the player chooses to update.
const update = registerSW({
  immediate: true,
  onNeedRefresh() {
    useStore.getState().notify({
      text: msg('Доступно обновление листа'), sticky: true,
      action: { label: msg('Обновить'), run: () => void update(true) },
    });
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode><SessionProvider><App /></SessionProvider></StrictMode>,
);
