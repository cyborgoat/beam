// Quick AI sends its argument on mount. Consume it at worker readiness, so
// an interrupted load can retry but a remount cannot repeat a model request.
export function oneShotArgument(value: string | null) {
  return () => {
    const argument = value;
    value = null;
    return argument;
  };
}

export type LaunchArgument = string | null | ReturnType<typeof oneShotArgument>;

// Keep only the search identity and explicit choice, never a stale row,
// list position, or command version. Consume the request at most once.
export class PendingOpen<Search> {
  private intent?: { search: Search; selection: string | null };

  private generation = 0;

  // Keep cancellation effective after Enter has handed the command to native code.
  beginCommand() {
    this.cancel();
    const generation = this.generation;
    return () => this.generation === generation;
  }

  queue(search: Search, selection: string | null) {
    this.intent = { search, selection };
  }

  cancel() {
    this.generation++;
    this.intent = undefined;
  }

  take(search: Search, highlightedId?: string) {
    const intent = this.intent;
    this.intent = undefined;
    return !!intent && intent.search === search && highlightedId !== undefined &&
      (intent.selection === null || intent.selection === highlightedId);
  }
}
