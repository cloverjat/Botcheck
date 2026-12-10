/** First value that parses to a finite number, else null. Missing data stays null, never 0. */
export function num(...vals: unknown[]): number | null {
  for (const v of vals) {
    if (v == null || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** An Apify dataset item that is really an error report (private, deleted, blocked…). */
export function itemError(it: Record<string, any>): string | null {
  const e = it.error ?? it.errorDescription ?? it.errorCode;
  return e ? String(it.errorDescription ?? e) : null;
}
