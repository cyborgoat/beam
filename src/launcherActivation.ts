// Keep only the search identity and explicit choice, never a stale row,
// list position, or command version. Consume the request at most once.
export class PendingOpen<Search> {
  private intent?: { search: Search; selection: string | null };

  queue(search: Search, selection: string | null) {
    this.intent = { search, selection };
  }

  cancel() {
    this.intent = undefined;
  }

  take(search: Search, highlightedId?: string) {
    const intent = this.intent;
    this.cancel();
    return !!intent && intent.search === search && highlightedId !== undefined &&
      (intent.selection === null || intent.selection === highlightedId);
  }
}
