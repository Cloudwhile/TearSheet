import React, { useLayoutEffect, useMemo, useRef } from 'react';

const ALLOWED_ELEMENTS = [
  'div',
  'h3',
  'h4',
  'h5',
  'p',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'strong',
  'em',
  'del',
  'a',
  'hr',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'span',
] as const;

const ALLOWED_ATTRIBUTES = [
  'class',
  'href',
  'target',
  'rel',
  'role',
  'aria-label',
  'tabindex',
] as const;

const ALLOWED_TAG_SET = new Set<string>(ALLOWED_ELEMENTS);
const ALLOWED_ATTR_SET = new Set<string>(ALLOWED_ATTRIBUTES);

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed, 'https://github.com');
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function formatInlineMarkdown(raw: string): string {
  const codeTokens: string[] = [];
  const withCodePlaceholders = raw.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code class="ts-md-inline-code">${escapeHtml(code)}</code>`);
    return `\u0000CODE_${idx}\u0000`;
  });

  // Preserve raw HTML tags so the downstream Sanitizer API / DOM allowlist scrubber
  // removes disallowed elements (such as <script> or <img>) cleanly rather than printing raw markup.
  let out = withCodePlaceholders.replace(
    /\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g,
    (_m, label: string, rawHref: string) => {
      const validHref = sanitizeHref(rawHref);
      const safeLabel = escapeHtml(label);
      if (!validHref) return safeLabel;
      return `<a href="${escapeHtml(validHref)}" target="_blank" rel="noopener noreferrer" class="ts-md-link">${safeLabel}</a>`;
    },
  );

  out = out.replace(/\*\*([^*]+)\*\*/g, (_m, inner: string) => `<strong>${escapeHtml(inner)}</strong>`);
  out = out.replace(/~~([^~]+)~~/g, (_m, inner: string) => `<del>${escapeHtml(inner)}</del>`);
  out = out.replace(
    /(^|[^*])\*([^*\n]+)\*/g,
    (_m, lead: string, inner: string) => `${lead}<em>${escapeHtml(inner)}</em>`,
  );

  return out.replace(/\u0000CODE_(\d+)\u0000/g, (_m, idxStr: string) => {
    return codeTokens[Number(idxStr)] ?? '';
  });
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

export function compileMarkdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block: <pre role="region" tabindex="0"><code>...</code></pre>
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().replace(/[^a-zA-Z0-9_-]/g, '');
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const ariaName = lang ? `${lang} 代码片段` : '代码片段';
      out.push(
        `<pre role="region" aria-label="${escapeHtml(ariaName)}" tabindex="0" class="ts-md-pre"><code>${escapeHtml(
          codeLines.join('\n'),
        )}</code></pre>`,
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr class="ts-md-hr" />');
      i++;
      continue;
    }

    // Headings (#, ## -> h3; ### -> h4; ####+ -> h5 to preserve sequential sub-page hierarchy)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const hashes = headingMatch[1].length;
      const tag = hashes <= 2 ? 'h3' : hashes === 3 ? 'h4' : 'h5';
      out.push(
        `<${tag} class="ts-md-${tag}">${formatInlineMarkdown(headingMatch[2].trim())}</${tag}>`,
      );
      i++;
      continue;
    }

    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const alignments = splitTableRow(lines[i + 1]).map((c) => {
        if (c.startsWith(':') && c.endsWith(':')) return 'ts-md-align-center';
        if (c.endsWith(':')) return 'ts-md-align-right';
        return 'ts-md-align-left';
      });
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      const thHtml = headers
        .map(
          (h, idx) =>
            `<th class="ts-md-th ${alignments[idx] ?? 'ts-md-align-left'}">${formatInlineMarkdown(h)}</th>`,
        )
        .join('');
      const trsHtml = bodyRows
        .map((row) => {
          const tds = headers
            .map(
              (_h, idx) =>
                `<td class="ts-md-td ${alignments[idx] ?? 'ts-md-align-left'}">${formatInlineMarkdown(row[idx] ?? '')}</td>`,
            )
            .join('');
          return `<tr>${tds}</tr>`;
        })
        .join('');
      out.push(
        `<div class="ts-md-table-wrap"><table class="ts-md-table"><thead><tr>${thHtml}</tr></thead><tbody>${trsHtml}</tbody></table></div>`,
      );
      continue;
    }

    // Blockquote / GitHub Alert
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      let alertLabel = '';
      if (quoteLines.length > 0) {
        const alertMatch = quoteLines[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i);
        if (alertMatch) {
          const kind = alertMatch[1].toUpperCase();
          const mapLabel: Record<string, string> = {
            NOTE: '说明',
            TIP: '提示',
            IMPORTANT: '重要',
            WARNING: '注意',
            CAUTION: '警示',
          };
          alertLabel = mapLabel[kind] ?? kind;
          quoteLines.shift();
        }
      }
      const body = quoteLines
        .filter((q) => q.length > 0)
        .map((q) => `<p class="ts-md-p">${formatInlineMarkdown(q)}</p>`)
        .join('');
      const prefix = alertLabel
        ? `<p class="ts-md-alert-title"><strong>${escapeHtml(alertLabel)}</strong></p>`
        : '';
      out.push(`<blockquote class="ts-md-quote">${prefix}${body}</blockquote>`);
      continue;
    }

    // Unordered list (including GFM task items)
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        const itemRaw = lines[i].trim().replace(/^[-*+]\s+/, '');
        const taskMatch = itemRaw.match(/^\[( |x|X)\]\s+(.+)$/);
        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === 'x';
          const mark = checked ? '☑ ' : '☐ ';
          items.push(
            `<li class="ts-md-li"><span class="ts-md-task">${mark}</span>${formatInlineMarkdown(
              taskMatch[2],
            )}</li>`,
          );
        } else {
          items.push(`<li class="ts-md-li">${formatInlineMarkdown(itemRaw)}</li>`);
        }
        i++;
      }
      out.push(`<ul class="ts-md-ul">${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const itemRaw = lines[i].trim().replace(/^\d+\.\s+/, '');
        items.push(`<li class="ts-md-li">${formatInlineMarkdown(itemRaw)}</li>`);
        i++;
      }
      out.push(`<ol class="ts-md-ol">${items.join('')}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('>') &&
      !/^(#{1,6})\s+/.test(lines[i].trim()) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    out.push(`<p class="ts-md-p">${formatInlineMarkdown(paraLines.join(' '))}</p>`);
  }

  return out.join('\n');
}

function scrubNodeTree(root: ParentNode, doc: Document): void {
  const children = Array.from(root.childNodes);
  for (const node of children) {
    if (node.nodeType === 3) {
      continue;
    }
    if (node.nodeType !== 1) {
      node.parentNode?.removeChild(node);
      continue;
    }
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    // Match native Sanitizer API behavior: remove disallowed elements together with their content
    if (!ALLOWED_TAG_SET.has(tag)) {
      el.parentNode?.removeChild(el);
      continue;
    }

    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (!ALLOWED_ATTR_SET.has(name)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href') {
        const safeUrl = sanitizeHref(attr.value);
        if (!safeUrl) {
          el.removeAttribute('href');
        } else {
          el.setAttribute('href', safeUrl);
        }
      }
    }

    if (tag === 'a' && el.hasAttribute('href')) {
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    }

    scrubNodeTree(el, doc);
  }
}

type ElementWithSetHTML = Element & {
  setHTML?: (
    input: string,
    options?: {
      sanitizer?: {
        elements: readonly string[];
        attributes: readonly string[];
      };
    },
  ) => void;
};

export function applySanitizedHtmlToElement(container: HTMLElement, rawHtml: string): void {
  if ('setHTML' in Element.prototype && typeof (container as ElementWithSetHTML).setHTML === 'function') {
    (container as ElementWithSetHTML).setHTML!(rawHtml, {
      sanitizer: {
        elements: ALLOWED_ELEMENTS,
        attributes: ALLOWED_ATTRIBUTES,
      },
    });
    return;
  }

  // Fallback for browsers / test runtimes without native Element.prototype.setHTML:
  // parse into an inert Document via DOMParser, prune disallowed elements & attributes,
  // and move the sanitized DOM nodes directly via replaceChildren (avoiding innerHTML mXSS).
  const parser = new DOMParser();
  const parsedDoc = parser.parseFromString(`<body>${rawHtml}</body>`, 'text/html');
  scrubNodeTree(parsedDoc.body, parsedDoc);
  const imported = Array.from(parsedDoc.body.childNodes).map((n) =>
    container.ownerDocument.importNode(n, true),
  );
  container.replaceChildren(...imported);
}

export function renderMarkdownToSanitizedHtml(markdown: string): string {
  const compiled = compileMarkdownToHtml(markdown);
  if (typeof document === 'undefined') return compiled;
  const host = document.createElement('div');
  applySanitizedHtmlToElement(host, compiled);
  return host.innerHTML;
}

export function PaperMarkdown({
  markdown,
  className = '',
}: {
  markdown: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const compiledHtml = useMemo(() => compileMarkdownToHtml(markdown), [markdown]);

  useLayoutEffect(() => {
    if (!ref.current) return;
    applySanitizedHtmlToElement(ref.current, compiledHtml);
  }, [compiledHtml]);

  return <div ref={ref} className={`ts-markdown font-hand text-sm text-ink ${className}`} />;
}
