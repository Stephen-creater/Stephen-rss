import { readFileSync, writeFileSync, existsSync } from 'fs';
import type { RawContentItem } from '../types.js';

interface SeenEntry {
  id: string;
  ts: number;
}

const TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export class SeenStore {
  private seen: Map<string, number>;
  private filePath: string;

  constructor(filePath = 'data/seen.json') {
    this.filePath = filePath;
    this.seen = new Map();
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf-8'));
      const now = Date.now();
      for (const entry of raw.seen ?? []) {
        if (now - entry.ts < TTL_MS) {
          this.seen.set(entry.id, entry.ts);
        }
      }
    } catch { /* start fresh */ }
  }

  has(id: string): boolean {
    return this.seen.has(id);
  }

  add(id: string): void {
    this.seen.set(id, Date.now());
  }

  persist(): void {
    const entries: SeenEntry[] = [];
    for (const [id, ts] of this.seen) {
      entries.push({ id, ts });
    }
    writeFileSync(this.filePath, JSON.stringify({ seen: entries }, null, 2));
  }

  filterNew(items: RawContentItem[]): RawContentItem[] {
    return items.filter((item) => {
      const key = `${item.platform}:${item.id}`;
      if (this.has(key)) return false;
      this.add(key);
      return true;
    });
  }
}
