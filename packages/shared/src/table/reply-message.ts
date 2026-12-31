/** Table routes send their own translated words, sometimes with more fields beside them. The words of the framework
 * itself are English and always come with a status. */
export function replyMessage(body: unknown): string | undefined {
  if (!body || typeof body !== 'object' || 'statusCode' in body ||
      !('message' in body) || typeof body.message !== 'string') return;
  return body.message || undefined;
}
