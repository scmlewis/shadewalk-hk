export interface HeapItem {
  node: number;
  priority: number;
}

/**
 * Binary min-heap priority queue for O(E log V) A* pathfinding.
 */
export class MinHeap {
  private readonly items: HeapItem[] = [];

  get size(): number {
    return this.items.length;
  }

  push(node: number, priority: number): void {
    this.items.push({ node, priority });
    this.bubbleUp(this.items.length - 1);
  }

  pop(): HeapItem | undefined {
    const len = this.items.length;
    if (len === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (len > 1) {
      this.items[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(index: number): void {
    let idx = index;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.items[idx].priority >= this.items[parent].priority) break;
      const tmp = this.items[idx];
      this.items[idx] = this.items[parent];
      this.items[parent] = tmp;
      idx = parent;
    }
  }

  private sinkDown(index: number): void {
    let idx = index;
    const len = this.items.length;
    while (true) {
      const left = (idx << 1) + 1;
      const right = left + 1;
      let smallest = idx;

      if (left < len && this.items[left].priority < this.items[smallest].priority) {
        smallest = left;
      }
      if (
        right < len &&
        this.items[right].priority < this.items[smallest].priority
      ) {
        smallest = right;
      }
      if (smallest === idx) break;

      const tmp = this.items[idx];
      this.items[idx] = this.items[smallest];
      this.items[smallest] = tmp;
      idx = smallest;
    }
  }
}
