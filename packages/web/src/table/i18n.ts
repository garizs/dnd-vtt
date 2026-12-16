// Source messages are also the Russian fallback. Keep other languages outside
// the bundle until there is a translation. No storage, network or DOM dependency.
type Catalog = Readonly<Record<string, string>>;

export function translator(catalog: Catalog) {
  return function msg(source: string | TemplateStringsArray, ...fields: unknown[]): string {
    if (typeof source === 'string') return Object.hasOwn(catalog, source) ? catalog[source]! : source;
    const key = source.reduce((s, part, i) => s + '{' + (i - 1) + '}' + part);
    const pattern = Object.hasOwn(catalog, key) ? catalog[key]! : key;
    // Replace once. User-entered names containing braces or "$&" stay literal.
    return pattern.replace(/\{(\d+)\}/g, (placeholder, index) =>
      Number(index) < fields.length ? String(fields[Number(index)]) : placeholder);
  };
}

export const msg = translator({});
