// Binary min-heap. The caller defines all tie-breaks, including insertion order.
export function priorityQueue<T>(compare: (a: T, b: T) => number) {
  const heap: T[] = [];

  function push(item: T) {
    let i = heap.length;
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (compare(heap[parent]!, item) <= 0) break;
      heap[i] = heap[parent]!;
      i = parent;
    }
    heap[i] = item;
  }

  function pop() {
    const first = heap[0];
    const last = heap.pop();
    if (!heap.length) return first;
    let i = 0;
    while (2 * i + 1 < heap.length) {
      let child = 2 * i + 1;
      if (child + 1 < heap.length && compare(heap[child + 1]!, heap[child]!) < 0) child++;
      if (compare(last!, heap[child]!) <= 0) break;
      heap[i] = heap[child]!;
      i = child;
    }
    heap[i] = last!;
    return first;
  }

  return { push, pop, peek: () => heap[0] };
}
