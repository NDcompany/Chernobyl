/** Several computers on one phone (ADR-030): what is said about them (pure, unit-tested). */

/** Part of a keystore key: those allow letters, digits, ".", "-" and "_" only, and an id comes from a scanned code. */
export function secretName(id: string): string {
  return id.replace(/[^A-Za-z0-9-]/g, (c) => `_${c.codePointAt(0)!.toString(16)}_`);
}

const list = (names: string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** The text of the ongoing notification. */
export function serviceLine(links: { name: string; up: boolean }[]): string {
  const up = links.filter((l) => l.up).map((l) => l.name);
  const down = links.filter((l) => !l.up).map((l) => l.name);
  return [up.length ? `Connected to ${list(up)}` : '', down.length ? `Connecting to ${list(down)}…` : '']
    .filter(Boolean)
    .join('. ');
}
