import type { Point } from './layout';

/** Saves moved blocks one at a time, so an older place never overwrites a newer one. */
export class PositionSaver {
  isSaving = false;
  private waiting = new Map<string, Point>();
  /** Where the server has a block that was moved. */
  private saved = new Map<string, Point>();
  private save: (id: string, at: Point) => Promise<unknown>;
  private onFailed: (id: string, savedAt: Point, err: unknown) => void;

  constructor(
    save: (id: string, at: Point) => Promise<unknown>,
    onFailed: (id: string, savedAt: Point, err: unknown) => void,
  ) {
    this.save = save;
    this.onFailed = onFailed;
  }

  move(id: string, from: Point, to: Point): void {
    if (!this.saved.has(id)) this.saved.set(id, from);
    this.waiting.set(id, to);
    if (!this.isSaving) void this.run();
  }

  forget(id: string): void {
    this.waiting.delete(id);
    this.saved.delete(id);
  }

  private async run(): Promise<void> {
    this.isSaving = true;
    for (let next = this.next(); next; next = this.next()) {
      const [id, at] = next;
      this.waiting.delete(id);
      try {
        await this.save(id, at);
        if (this.saved.has(id)) this.saved.set(id, at);
      } catch (err) {
        const savedAt = this.saved.get(id);
        // Moved again meanwhile: that place is saved next
        if (savedAt && !this.waiting.has(id)) this.onFailed(id, savedAt, err);
      }
    }
    this.isSaving = false;
  }

  private next(): [string, Point] | undefined {
    return this.waiting.entries().next().value;
  }
}
