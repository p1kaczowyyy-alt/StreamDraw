/**
 * Escape a CSV cell and neutralize spreadsheet formulas from untrusted values.
 * Prefixes formula-leading values with an apostrophe before quoting.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^\s*[-=+@]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
}
