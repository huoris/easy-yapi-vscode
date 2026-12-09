import type { MockRule } from './java/schema';

export function parseProperties(text: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//') || line.startsWith('/*') || line.startsWith('*')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key) result.set(key, value);
  }
  return result;
}

export function parseMockRules(properties: Map<string, string>): MockRule[] {
  const rules: MockRule[] = [];
  for (const [key, value] of properties) {
    const match = key.match(/^mock\.\[(.+)\]$/i);
    if (!match) continue;
    const pattern = match[1];
    const separator = pattern.indexOf('|');
    if (separator >= 0) {
      rules.push({
        namePattern: pattern.slice(0, separator).trim(),
        typePattern: pattern.slice(separator + 1).trim(),
        value,
      });
    } else {
      rules.push({ namePattern: pattern.trim(), typePattern: '', value });
    }
  }
  return rules;
}

