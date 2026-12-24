/** Between two letters the pen is up but the palm may land again; it must not leave marks. */
const PALM_GUARD_MS = 800;

/** Decides which pointer may draw when a pen, fingers and a resting palm share the screen. */
export class InputGate {
  now = () => performance.now();

  private touches = new Set<number>();
  private penId: number | null = null;
  private penLiftedAt = -Infinity;
  private draft: { id: number; type: string; cancel: () => void } | null = null;

  get penDown(): boolean {
    return this.penId !== null;
  }

  /** Call for every pointer that lands, before asking canDraw. */
  down(id: number, type: string, isPrimary = false): void {
    // A primary touch is the only finger on screen, so older ones were lifted unseen.
    if (type === 'touch' && isPrimary) this.touches.clear();
    if (type === 'pen') this.penId = id;
    else if (type === 'touch') this.touches.add(id);
    else return;
    if (this.draft?.type === 'touch' && this.draft.id !== id) {
      const { cancel } = this.draft;
      this.draft = null;
      cancel();
    }
  }

  up(id: number): void {
    this.touches.delete(id);
    if (this.penId !== id) return;
    this.penId = null;
    this.penLiftedAt = this.now();
  }

  canDraw(type: string): boolean {
    if (type !== 'touch') return true;
    const palmLikely = this.penDown || this.now() - this.penLiftedAt < PALM_GUARD_MS;
    return !palmLikely && this.touches.size === 1;
  }

  /** Register an unfinished stroke; `cancel` runs if a pen or a second finger takes over. */
  begin(id: number, type: string, cancel: () => void): void {
    this.draft = { id, type, cancel };
  }

  end(id: number): void {
    if (this.draft?.id === id) this.draft = null;
  }
}
