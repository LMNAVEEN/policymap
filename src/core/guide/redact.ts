/**
 * Removes what must not leave the computer before text is sent to a model: URLs, tenant
 * names, emails, GUIDs, key container names and secret-looking settings. Each value gets
 * a placeholder such as TENANT_1, the same value always the same placeholder, so the model
 * can still see that two places name the same thing. `restore` puts the values back into
 * the model's answer.
 */

export type Category = 'URL' | 'EMAIL' | 'TENANT' | 'GUID' | 'KEY' | 'SECRET';

export const CATEGORY_TEXT: Record<Category, [one: string, many: string]> = {
  URL: ['web address', 'web addresses'],
  EMAIL: ['email address', 'email addresses'],
  TENANT: ['tenant name', 'tenant names'],
  GUID: ['GUID', 'GUIDs'],
  KEY: ['key container name', 'key container names'],
  SECRET: ['secret-looking value', 'secret-looking values'],
};

// No word boundary in front: a value inside an Id (TpEngine_<guid>) becomes TpEngine_GUID_1.
const PLACEHOLDER = /(URL|EMAIL|TENANT|GUID|KEY|SECRET)_(\d+)(?!\d)/g;

/** Metadata keys whose values identify an app, a tenant or a credential. */
const SECRET_KEYS = /secret|password|passwd|pwd|token|client_?id|audience|app_?id|applicationobjectid|api_?key|connection|tenant|domain|resource_?id|issuer|thumbprint|certificate/i;

interface Rule {
  category: Category;
  pattern: RegExp;
  /** Which capture group holds the value to hide; 0 for the whole match. */
  group: number;
}

// Order matters: whole URLs first, so their tenant names and GUIDs go with them.
const RULES: Rule[] = [
  { category: 'URL', pattern: /\b(?:https?|wss?|ftp):\/\/[^\s"'<>]+/gi, group: 0 },
  { category: 'EMAIL', pattern: /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, group: 0 },
  { category: 'TENANT', pattern: /\b[\w-]+\.(?:onmicrosoft\.com|b2clogin\.com|ciamlogin\.com)\b/gi, group: 0 },
  { category: 'TENANT', pattern: /\b(?:TenantId|TenantObjectId|DeploymentMode)\s*=\s*["']([^"']+)["']/g, group: 1 },
  { category: 'SECRET', pattern: /<Item\s+Key\s*=\s*["']([^"']*)["'][^>]*>([^<]+)<\/Item>/g, group: 2 },
  { category: 'KEY', pattern: /\bStorageReferenceId\s*=\s*["']([^"']+)["']/g, group: 1 },
  { category: 'GUID', pattern: /(?<![0-9a-f])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f])/gi, group: 0 },
  // Long opaque strings with letters and digits mixed: tokens, keys, connection strings.
  { category: 'SECRET', pattern: /[A-Za-z0-9+/_=-]{32,}/g, group: 0 },
];

function looksOpaque(s: string): boolean {
  const digits = s.replace(/\D/g, '').length;
  const letters = s.replace(/[^A-Za-z]/g, '').length;
  // Ids like AAD-UserReadUsingObjectId-CheckRefreshTokenDate are long but made of words.
  return digits >= 4 && letters >= 4 && !/^[A-Za-z]+(?:[-_.][A-Za-z0-9]+)*$/.test(s);
}

export class Redactor {
  private toPlaceholder = new Map<string, string>();
  private toValue = new Map<string, string>();
  private next: Record<Category, number> = { URL: 0, EMAIL: 0, TENANT: 0, GUID: 0, KEY: 0, SECRET: 0 };
  /** Placeholder-like words already in the source, which must never be confused with ours. */
  private taken = new Set<string>();

  private placeholder(category: Category, value: string): string {
    const known = this.toPlaceholder.get(value);
    if (known) return known;
    let name: string;
    do name = `${category}_${++this.next[category]}`;
    while (this.taken.has(name));
    this.toPlaceholder.set(value, name);
    this.toValue.set(name, value);
    return name;
  }

  redact(text: string): string {
    for (const m of text.matchAll(PLACEHOLDER)) this.taken.add(m[0]);
    let out = text;
    for (const rule of RULES) {
      out = out.replace(rule.pattern, (match, ...groups: unknown[]) => {
        if (rule.category === 'SECRET' && rule.group === 0 && !looksOpaque(match)) return match;
        if (rule.group === 0) return isPlaceholder(match) ? match : this.placeholder(rule.category, match);
        const value = groups[rule.group - 1] as string;
        if (rule.pattern.source.startsWith('<Item') && !SECRET_KEYS.test(groups[0] as string)) return match;
        if (!value.trim() || isPlaceholder(value.trim())) return match;
        const at = match.lastIndexOf(value);
        return match.slice(0, at) + this.placeholder(rule.category, value) + match.slice(at + value.length);
      });
    }
    return out;
  }

  /** Puts the hidden values back. Placeholders that were never handed out stay as they are. */
  restore(text: string): string {
    return text.replace(PLACEHOLDER, (name) => this.toValue.get(name) ?? name);
  }

  /** Placeholders in a text that this redactor did not hand out: the model invented them. */
  unknownPlaceholders(text: string): string[] {
    return [...text.matchAll(PLACEHOLDER)].map((m) => m[0]).filter((n) => !this.toValue.has(n) && !this.taken.has(n));
  }

  /** How many values of each kind were hidden. */
  summary(): Partial<Record<Category, number>> {
    const out: Partial<Record<Category, number>> = {};
    for (const name of this.toValue.keys()) {
      const category = name.slice(0, name.indexOf('_')) as Category;
      out[category] = (out[category] ?? 0) + 1;
    }
    return out;
  }
}

function isPlaceholder(s: string): boolean {
  return /^(URL|EMAIL|TENANT|GUID|KEY|SECRET)_\d+$/.test(s);
}

export function describeSummary(summary: Partial<Record<Category, number>>): string {
  const parts = Object.entries(summary).map(([c, n]) => `${n} ${CATEGORY_TEXT[c as Category][n === 1 ? 0 : 1]}`);
  return parts.length ? `Hidden: ${parts.join(', ')}.` : 'Nothing needed hiding.';
}
