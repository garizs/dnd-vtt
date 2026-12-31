import type { ComponentPropsWithRef } from 'react';
import '@garizs/dnd-ui/styles.css';
import '@garizs/dnd-ui/table.css';
import { setArtSource } from '@garizs/dnd-ui/drawings';
import { UiRoot } from '@garizs/dnd-ui/Root';
import { TableRoot } from '@garizs/dnd-ui/table/Root';
import { uiLabels } from './ui-labels.ts';
import { tableLabels } from './ui-table-labels.ts';

// The sheet inside the table already serves every drawing. One copy is enough for both.
setArtSource('/sheet/assets/');

/** Root for screens built from the shared components. Older screens do not need it:
 * inside [data-ui] their buttons and fields would look different. */
export function TableUi(props: Omit<ComponentPropsWithRef<typeof UiRoot>, 'labels'>) {
  return <UiRoot {...props} labels={uiLabels} />;
}

/** Root for the screens of the game master, the preparation and the television. The outer
 * element only carries the words of the library and takes no part in the layout. */
export function GmUi(props: Omit<ComponentPropsWithRef<typeof TableRoot>, 'labels'>) {
  return <UiRoot labels={uiLabels} style={{ display: 'contents' }}><TableRoot {...props} labels={tableLabels} /></UiRoot>;
}
