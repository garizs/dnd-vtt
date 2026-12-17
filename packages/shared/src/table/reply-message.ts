/** Table routes send their own translated errors as a one-field object. */
export function replyMessage(body: unknown): string | undefined {
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 1 ||
      !('message' in body) || typeof body.message !== 'string') return;
  return body.message || undefined;
}
