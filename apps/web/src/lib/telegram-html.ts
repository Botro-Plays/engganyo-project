/**
 * Telegram-flavoured HTML used by announcement text. The bot renders it with parse_mode=HTML, so the web
 * composer needs (1) helpers that wrap a text selection in a tag and (2) a safe parser for the live preview.
 * No DOM is used: the parser only understands the tags Telegram supports and treats everything else as text.
 */

export type TgTag = 'b' | 'i' | 'u' | 's' | 'code' | 'pre' | 'a' | 'blockquote' | 'spoiler';

export type TgNode =
  | { kind: 'text'; text: string }
  | { kind: 'el'; tag: TgTag; href?: string; children: TgNode[] };

const ALIASES: Record<string, TgTag> = {
  b: 'b',
  strong: 'b',
  i: 'i',
  em: 'i',
  u: 'u',
  ins: 'u',
  s: 's',
  strike: 's',
  del: 's',
  code: 'code',
  pre: 'pre',
  a: 'a',
  blockquote: 'blockquote',
  'tg-spoiler': 'spoiler',
};

const ENTITIES: Record<string, string> = {
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(lt|gt|amp|quot|#39);/g, (m) => ENTITIES[m] ?? m);
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function safeHref(raw: string): string | null {
  const href = decodeEntities(raw.trim());
  return /^(https?:\/\/|tg:\/\/)[^\s"'<>]+$/i.test(href) ? href : null;
}

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)\s*>/g;

function hrefOf(attrs: string): string | undefined {
  const m = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
  return m ? (safeHref(m[1] ?? m[2] ?? '') ?? undefined) : undefined;
}

export function parseTelegramHtml(input: string): TgNode[] {
  const root: TgNode[] = [];
  const stack: Array<{ tag: TgTag; children: TgNode[]; href?: string }> = [];
  const push = (node: TgNode) =>
    (stack.length ? stack[stack.length - 1].children : root).push(node);
  const text = (value: string) => {
    if (value) push({ kind: 'text', text: decodeEntities(value) });
  };
  const close = () => {
    const top = stack.pop();
    if (top) push({ kind: 'el', tag: top.tag, href: top.href, children: top.children });
  };
  let last = 0;
  TAG_RE.lastIndex = 0;
  for (let m = TAG_RE.exec(input); m; m = TAG_RE.exec(input)) {
    const [whole, slash, name, attrs] = m;
    const lower = name.toLowerCase();
    let tag = ALIASES[lower];
    if (!tag && lower === 'span' && /class\s*=\s*["']tg-spoiler["']/i.test(attrs ?? ''))
      tag = 'spoiler';
    if (!tag && lower === 'span' && slash) {
      const open = [...stack].reverse().findIndex((e) => e.tag === 'spoiler');
      if (open !== -1) tag = 'spoiler';
    }
    if (!tag) continue;
    text(input.slice(last, m.index));
    last = m.index + whole.length;
    if (slash) {
      const idx = stack.map((e) => e.tag).lastIndexOf(tag);
      if (idx === -1) {
        text(whole);
        continue;
      }
      while (stack.length > idx) close();
    } else {
      stack.push({ tag, children: [], href: tag === 'a' ? hrefOf(attrs ?? '') : undefined });
    }
  }
  text(input.slice(last));
  while (stack.length) close();
  return root;
}

/** Problems a person should fix before sending (Telegram rejects unbalanced or unknown markup). */
export function telegramHtmlProblems(input: string): string[] {
  const problems: string[] = [];
  const stack: string[] = [];
  TAG_RE.lastIndex = 0;
  for (let m = TAG_RE.exec(input); m; m = TAG_RE.exec(input)) {
    const [, slash, name, attrs] = m;
    const lower = name.toLowerCase();
    const known = lower in ALIASES || (lower === 'span' && /tg-spoiler/i.test(attrs ?? ''));
    if (!known) {
      if (lower !== 'span') problems.push(`<${lower}> is not supported by Telegram`);
      continue;
    }
    if (slash) {
      if (stack[stack.length - 1] === lower) stack.pop();
      else problems.push(`</${lower}> closes nothing`);
    } else {
      stack.push(lower);
      if (lower === 'a' && !hrefOf(attrs ?? '')) problems.push('Link needs an https:// address');
    }
  }
  for (const open of stack) problems.push(`<${open}> is never closed`);
  return [...new Set(problems)];
}

export type WrapResult = { value: string; start: number; end: number };

export function wrapSelection(
  value: string,
  start: number,
  end: number,
  tag: string,
  attrs = '',
  placeholder = 'text',
): WrapResult {
  const open = `<${tag}${attrs ? ` ${attrs}` : ''}>`;
  const close = `</${tag}>`;
  const selected = value.slice(start, end) || placeholder;
  const next = value.slice(0, start) + open + selected + close + value.slice(end);
  const from = start + open.length;
  return { value: next, start: from, end: from + selected.length };
}
