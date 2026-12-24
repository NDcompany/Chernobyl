/** Speech to text helpers (pure, unit-tested). */

/** What was in the box and what was heard, with one space between them. */
export function joinSpeech(before: string, heard: string): string {
  const said = heard.trim();
  if (!said) return before;
  if (!before.trim()) return said.charAt(0).toUpperCase() + said.slice(1);
  return /\s$/.test(before) ? before + said : `${before} ${said}`;
}

/** The language is on the phone itself, so no sound has to leave it. `en-IN` and `en_in` are the same. */
export function localSpeech(installed: readonly string[], lang: string): boolean {
  const same = (l: string) => l.replace('_', '-').toLowerCase();
  return installed.some((l) => same(l) === same(lang));
}

/** What to say about an error code of the speech service; nothing when there is nothing to do about it. */
export function speechProblem(code: string): string | undefined {
  switch (code) {
    case 'aborted':
      return undefined;
    case 'no-speech':
    case 'speech-timeout':
      return 'Nothing was heard. Try again';
    case 'network':
      return 'Speech recognition needs the internet right now';
    case 'not-allowed':
      return 'CHERNOBYL may not use the microphone';
    case 'language-not-supported':
      return 'This phone cannot listen in your language yet';
    case 'busy':
    case 'too-many-requests':
      return 'The microphone is busy. Try again in a moment';
    default:
      return 'The phone could not understand that. Try again';
  }
}
