// Unknown prefixes stay literal so times, URLs and message fragments remain searchable.
export function searchTerms(query: string, keys: readonly string[]) {
  const known = new Set(keys);
  const tokens = query.toLowerCase().match(/(?:[^\s"]|"[^"]*"?)+/g) ?? [];
  const terms = tokens.map((token) => {
    const exclude = token.startsWith("-") && token.length > 1;
    const text = token.slice(exclude ? 1 : 0).replaceAll('"', "");
    const split = text.indexOf(":");
    const key = split > 0 ? text.slice(0, split) : "";
    return {
      exclude,
      key: known.has(key) ? key : "",
      value: known.has(key) ? text.slice(split + 1) : text,
    };
  });
  return (text: string, fields: Record<string, string>) => {
    const lower = text.toLowerCase();
    return terms.every(
      ({ exclude, key, value }) =>
        (key ? fields[key]?.toLowerCase() === value : lower.includes(value)) !==
        exclude,
    );
  };
}
