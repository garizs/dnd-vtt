import { useEffect, useState } from 'react';
import { colors } from '@vtt/shared/table/protocol.ts';
import { crop, loadImage } from '../table/Editor.tsx';
import { ru } from '../table/ru.ts';
import { mobLibrary } from './mob-saves.ts';

/* The face of a mob or of a hero in the preparation: a file, a portrait from the GM's library, a colour. */

const side = 256;
export const swatches = colors.map((value, i) => ({ value, name: ru.colors[i]! }));

export async function pictureOf(file: File): Promise<string> {
  const img = await loadImage(file), canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  crop(img, canvas);
  return canvas.toDataURL('image/jpeg', .87);
}
/** The list has them small, the table takes the whole one. */
export const photoOf = (id: string): Promise<string> => mobLibrary.get(id).then(({ image }) => image ?? Promise.reject(Error()));

/** The portraits the GM has put aside in the library. Without them there are still the drawings and a file. */
export type Photos = { id: string; name: string; image: string }[];
let photos: Photos | undefined;
export function usePhotos(): Photos {
  const [list, setList] = useState(photos);
  useEffect(() => {
    let live = true;
    mobLibrary.list({ kind: 'portrait' }).then(rows => {
      photos = rows.flatMap(({ id, name, preview }) => preview ? [{ id, name, image: preview }] : []);
      if (live) setList(photos);
    }, () => {});
    return () => { live = false; };
  }, []);
  return list ?? [];
}
