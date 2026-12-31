import Link from 'next/link';
import type { ReactNode } from 'react';
import { sanitizeContentUrl, sanitizeExternalHttpUrl } from '@/lib/content-i18n';

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Match ![alt](url), [label](url), **bold**, *italic*, `code`
  const tokenRe = /(!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];

    if (token.startsWith('![')) {
      const m = token.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      const imgSrc = m ? sanitizeExternalHttpUrl(m[2]) : null;
      if (m && imgSrc) {
        nodes.push(
          <img
            key={`img-${key++}`}
            src={imgSrc}
            alt={m[1]}
            loading="lazy"
            className="my-4 max-w-full border border-[#1a1d21]/12"
          />,
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      const href = m ? sanitizeContentUrl(m[2]) : null;
      if (m && href) {
        const isExt = /^https?:\/\//i.test(href);
        nodes.push(
          isExt ? (
            <a
              key={`a-${key++}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4 text-[#a43d27] hover:opacity-80"
            >
              {m[1]}
            </a>
          ) : (
            <Link
              key={`link-${key++}`}
              href={href}
              className="underline underline-offset-4 text-[#a43d27] hover:opacity-80"
            >
              {m[1]}
            </Link>
          ),
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`b-${key++}`} className="font-semibold text-[#1a1d21]">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={`i-${key++}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`c-${key++}`}
          className="px-1.5 py-0.5 bg-[#1a1d21]/6 font-mono text-[0.9em]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  return stripped.split('|').map((cell) => cell.trim());
}

function isTableSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableAlignments(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map((c) => {
    if (c.startsWith(':') && c.endsWith(':')) return 'center';
    if (c.endsWith(':')) return 'right';
    return 'left';
  });
}

function isHorizontalRule(trimmed: string): boolean {
  return /^([-*_])\1{2,}$/.test(trimmed.replace(/\s+/g, ''));
}

function isBlockStarter(trimmed: string, nextLine?: string): boolean {
  return (
    trimmed.startsWith('### ') ||
    trimmed.startsWith('## ') ||
    trimmed.startsWith('# ') ||
    trimmed === '>' ||
    trimmed.startsWith('> ') ||
    isHorizontalRule(trimmed) ||
    (trimmed.includes('|') && nextLine !== undefined && isTableSeparatorRow(nextLine)) ||
    /^[-*]\s+/.test(trimmed) ||
    /^\d+\.\s+/.test(trimmed)
  );
}

export function SimpleMarkdown({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h3 key={`h3-${key++}`} className="font-serif-editorial text-lg text-[#1a1d21] pt-3">
          {renderInline(trimmed.slice(4))}
        </h3>,
      );
      i++;
      continue;
    }

    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h2 key={`h2-${key++}`} className="font-serif-editorial text-xl text-[#1a1d21] pt-4">
          {renderInline(trimmed.slice(3))}
        </h2>,
      );
      i++;
      continue;
    }

    if (trimmed.startsWith('# ')) {
      blocks.push(
        <h1 key={`h1-${key++}`} className="font-serif-editorial text-2xl text-[#1a1d21] pt-4">
          {renderInline(trimmed.slice(2))}
        </h1>,
      );
      i++;
      continue;
    }

    if (trimmed === '>' || trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qt = lines[i]!.trim();
        if (qt === '>') {
          quoteLines.push('');
          i++;
        } else if (qt.startsWith('> ')) {
          quoteLines.push(qt.slice(2));
          i++;
        } else {
          break;
        }
      }
      blocks.push(
        <blockquote
          key={`q-${key++}`}
          className="border-l-2 border-[#a43d27] pl-4 py-1 text-[#1a1d21]/75 italic space-y-1"
        >
          {quoteLines
            .filter((q) => q.length > 0)
            .map((q, idx) => (
              <p key={idx}>{renderInline(q)}</p>
            ))}
        </blockquote>,
      );
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^[-*]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${key++}`} className="list-disc pl-5 space-y-1.5">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${key++}`} className="list-decimal pl-5 space-y-1.5">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    if (isHorizontalRule(trimmed)) {
      blocks.push(<hr key={`hr-${key++}`} className="border-t border-[#1a1d21]/12 my-4" />);
      i++;
      continue;
    }

    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorRow(lines[i + 1]!)
    ) {
      const headers = splitTableRow(trimmed);
      const alignments = parseTableAlignments(lines[i + 1]!);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const rowTrimmed = lines[i]!.trim();
        if (!rowTrimmed || !rowTrimmed.includes('|')) break;
        bodyRows.push(splitTableRow(rowTrimmed));
        i++;
      }
      blocks.push(
        <div key={`tbl-${key++}`} className="overflow-x-auto border border-[#1a1d21]/15 bg-white">
          <table className="w-full border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#1a1d21]/[0.04] border-b border-[#1a1d21]/15">
                {headers.map((h, idx) => (
                  <th
                    key={idx}
                    style={{ textAlign: alignments[idx] ?? 'left' }}
                    className="px-3 py-2.5 font-semibold text-[#1a1d21] border-r last:border-r-0 border-[#1a1d21]/10"
                  >
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1a1d21]/10">
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-[#1a1d21]/[0.015]">
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      style={{ textAlign: alignments[cIdx] ?? 'left' }}
                      className="px-3 py-2 text-[#1a1d21]/85 border-r last:border-r-0 border-[#1a1d21]/10 align-top"
                    >
                      {renderInline(row[cIdx] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const pt = lines[i]!.trim();
      if (!pt || isBlockStarter(pt, lines[i + 1])) break;
      paraLines.push(pt);
      i++;
    }
    if (paraLines.length === 0) {
      // Defensive guard against unexpected non-advancing state
      i++;
      continue;
    }
    blocks.push(
      <p key={`p-${key++}`} className="leading-[1.85] text-[#1a1d21]/85">
        {renderInline(paraLines.join(' '))}
      </p>,
    );
  }

  return <div className="space-y-4 text-sm sm:text-base">{blocks}</div>;
}
