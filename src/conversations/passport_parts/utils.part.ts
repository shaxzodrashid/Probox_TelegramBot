export function normalizeButtonText(value?: string): string {
  return (value || '')
    .normalize('NFKC')
    // Remove emojis and special characters
    .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '')
    // Remove variation selectors and other invisibles
    .replace(/[\u200B-\u200D]|\uFE0F/g, '')
    // Unify all types of quotes and apostrophes to standard single quote
    .replace(/[\u02BB\u02BC\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
}
