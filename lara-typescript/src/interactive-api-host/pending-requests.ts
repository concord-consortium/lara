interface IPendingEntry<T> {
  interactiveId: string;
  resolve: (outcome: T) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Host-to-interactive requests waiting for an answer. Each settles once: by its answer, by its timeout, or for
 * every request to an interactive at once when that interactive is removed or reloads. Settling an id that is no
 * longer pending does nothing, so a late answer is ignored, and an answer settles only a request made to the
 * interactive that sent it.
 */
export class PendingRequests<T> {
  private entries = new Map<string, IPendingEntry<T>>();
  private prefix = Math.random().toString(36).slice(2, 8);
  private counter = 0;

  public nextId(): string {
    this.counter += 1;
    return `${this.prefix}-${this.counter}`;
  }

  public add(id: string, interactiveId: string, timeoutMs: number, onTimeout: () => T): Promise<T> {
    return new Promise<T>(resolve => {
      const timer = setTimeout(() => this.settle(id, onTimeout()), timeoutMs);
      this.entries.set(id, { interactiveId, resolve, timer });
    });
  }

  public settle(id: string, outcome: T, fromInteractiveId?: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || (fromInteractiveId !== undefined && entry.interactiveId !== fromInteractiveId)) {
      return false;
    }
    clearTimeout(entry.timer);
    this.entries.delete(id);
    entry.resolve(outcome);
    return true;
  }

  /** Keeps id pending with no time limit; true when it was pending. */
  public stopTimer(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) {
      return false;
    }
    clearTimeout(entry.timer);
    return true;
  }

  public settleAll(interactiveId: string, outcome: T): void {
    const ids: string[] = [];
    this.entries.forEach((entry, id) => {
      if (entry.interactiveId === interactiveId) {
        ids.push(id);
      }
    });
    ids.forEach(id => this.settle(id, outcome));
  }
}
