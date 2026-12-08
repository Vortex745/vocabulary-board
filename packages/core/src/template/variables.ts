const VARIABLE_PATTERN = /\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g;

export function extractTemplateVariables(content: string): string[] {
  const seen = new Set<string>();
  const variables: string[] = [];

  for (const match of content.matchAll(VARIABLE_PATTERN)) {
    const rawName = match[1]?.trim();
    if (rawName && !seen.has(rawName)) {
      seen.add(rawName);
      variables.push(rawName);
    }
  }

  return variables;
}

export function renderTemplate(
  content: string,
  values: Readonly<Record<string, string>>,
): string {
  return content.replace(VARIABLE_PATTERN, (fullMatch, rawName: string) => {
    const key = rawName.trim();
    const value = values[key];
    return value !== undefined ? value : fullMatch;
  });
}
