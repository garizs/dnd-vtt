// A stalled response (including its body) must not hold a tile forever.
// Reconnecting the table cancels this whole job, including any backoff.
export function loadTile(
  network: EventTarget,
  request: (signal: AbortSignal) => Blob | Promise<Blob | undefined>,
  ready: (blob: Blob) => void,
) {
  let pending: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let delay = 1000;
  function cancel() {
    clearTimeout(timer);
    network.removeEventListener('online', load);
    pending?.abort();
    pending = undefined;
  }
  function retry() {
    cancel();
    timer = setTimeout(load, delay);
    delay = Math.min(delay * 2, 30_000);
    network.addEventListener('online', load);
  }
  async function load() {
    cancel();
    pending = new AbortController();
    const { signal } = pending;
    timer = setTimeout(retry, 12_000);
    try {
      const blob = await request(signal);
      if (signal.aborted) return;
      clearTimeout(timer);
      pending = undefined;
      if (blob) ready(blob); // A hidden tile is not a network failure.
    } catch {
      if (!signal.aborted) retry();
    }
  }
  void load();
  return cancel;
}
