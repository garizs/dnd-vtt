/** Along one axis: a caption goes back from its point or forward, from and to are the bounds of what is seen. The wished
 * side stands while the caption fits there, otherwise it takes the roomier one. A point out of sight moves it by the shift
 * to the nearest bound, so the feet are read wherever the end of the line lies. */
export function captionSide(at: number, from: number, to: number, size: number, wished = true) {
  const point = Math.max(from, Math.min(to, at)), before = point - from, after = Math.max(0, to - point);
  const back = wished ? before >= size || before >= after : after < size && before > after;
  return { back, shift: point - at, room: back ? before : after };
}
