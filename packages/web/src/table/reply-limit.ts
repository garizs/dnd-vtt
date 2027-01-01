/** How long a phone waits for the answer to a command before it gives the socket up. A new way in, or an entry, gets
 * longer. A frame with a whole sheet goes slowly over Wi-Fi: a second more for every 50 KB. */
export function replyLimit(connected: boolean, size: number): number {
  return (connected ? 1500 : 4500) + size / 50;
}
