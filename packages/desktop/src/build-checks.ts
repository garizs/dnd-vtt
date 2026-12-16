import { gzipSync } from 'node:zlib';

// SEA embeds the value of "main" verbatim. Check the uncompressed payload
// as well as the final executable before copying anything into the output.
export function checkPaths(roots: string[]) {
  const paths = new Set<string>();
  for (const root of roots) {
    if (!root) continue;
    paths.add(root);
    paths.add(root.replaceAll('\\', '/'));
    paths.add(root.replaceAll('\\', '\\\\'));
  }
  const markers = [...paths].flatMap(p => [Buffer.from(p), Buffer.from(p, 'utf16le')]);
  return (bytes: Buffer) => {
    if (markers.some(marker => bytes.includes(marker))) {
      throw Error('В сборке найден локальный путь. Выдача EXE остановлена.');
    }
  };
}

export function buildTime(epoch?: string) {
  if (epoch === undefined) return new Date().toISOString();
  const time = new Date(Number(epoch) * 1000);
  if (!/^\d+$/.test(epoch) || !Number.isFinite(time.getTime())) {
    throw Error('SOURCE_DATE_EPOCH должен содержать целое число секунд от начала эпохи Unix.');
  }
  return time.toISOString();
}

export function archiveFiles(files: ReadonlyMap<string, Buffer>) {
  return gzipSync(JSON.stringify([...files.keys()].sort().map(name => [name, files.get(name)!.toString('base64')])));
}
