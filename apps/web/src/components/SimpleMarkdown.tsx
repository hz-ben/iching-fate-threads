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

function isBlockStarter(trimmed: string): boolean {
  return (
    trimmed.startsWith('### ') ||
    trimmed.startsWith('## ') ||
    trimmed.startsWith('# ') ||
    trimmed === '>' ||
    trimmed.startsWith('> ') ||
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

    const paraLines: string[] = [];
    while (i < lines.length) {
      const pt = lines[i]!.trim();
      if (!pt || isBlockStarter(pt)) break;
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
