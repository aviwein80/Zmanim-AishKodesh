/**
 * Tiny polyfills for older Chromium/WebView builds (the board supports Chrome 73+).
 * Imported first by main.ts so they are in place before @hebcal/core renders anything.
 */
interface StringWithReplaceAll {
  replaceAll?: (search: string | RegExp, replacement: string) => string;
}

// Chrome 85+. hebcal calls it with plain-string patterns when rendering names/dates.
if (!(String.prototype as StringWithReplaceAll).replaceAll) {
  Object.defineProperty(String.prototype, 'replaceAll', {
    configurable: true,
    writable: true,
    value(this: string, search: string | RegExp, replacement: string): string {
      return typeof search === 'string' ? this.split(search).join(replacement) : this.replace(search, replacement);
    },
  });
}

export {};
