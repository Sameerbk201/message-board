import { stripVTControlCharacters } from 'node:util';

/** Keep remote text from writing terminal escape sequences or control commands. */
export function safeTerminalText(text: string): string {
  return Array.from(stripVTControlCharacters(text))
    .filter((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code === 9 || code === 10 || (code >= 32 && (code < 127 || code > 159));
    })
    .join('');
}
