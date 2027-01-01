import { Fragment, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Code2, FileText, Terminal } from 'lucide-react';
import WatermarkOverlay from './viewers/WatermarkOverlay.jsx';

function sanitizeHtmlSnippet(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<(object|embed|meta|link|base)[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, 'blocked:');
}

function buildImageDataSrc(mimeType, data) {
  const cleanMime = String(mimeType || 'image/png').trim();
  const cleanData = String(data || '').replace(/\s+/g, '');
  if (cleanData.startsWith('data:')) return cleanData;
  return `data:${cleanMime};base64,${cleanData}`;
}

function resolveImageTarget(rawSrc, attachments = {}) {
  const target = String(rawSrc || '').trim();
  if (!target) return null;

  if (target.startsWith('attachment:')) {
    const key = target.slice('attachment:'.length);
    const att = attachments?.[key];
    if (!att?.data) return null;
    return buildImageDataSrc(att.mimeType, att.data);
  }

  if (/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,/i.test(target)) {
    return target;
  }

  if (/^https?:\/\//i.test(target)) {
    return target;
  }

  return null;
}

function renderInlineMarkdown(text, attachments, keyPrefix) {
  const normalized = String(text || '').replace(/(!\[[^\]]*\])\s+\(([^)]+)\)/g, '$1($2)');

  const tokens = [];
  const pattern =
    /(!\[[^\]]*\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;

  let lastIdx = 0;
  let match;
  let partIdx = 0;

  while ((match = pattern.exec(normalized)) !== null) {
    if (match.index > lastIdx) {
      tokens.push(
        <Fragment key={`${keyPrefix}-t-${partIdx++}`}>
          {normalized.slice(lastIdx, match.index)}
        </Fragment>
      );
    }

    const token = match[0];
    if (token.startsWith('![')) {
      const m = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token);
      if (m) {
        const alt = m[1] || 'Embedded image';
        const src = resolveImageTarget(m[2], attachments);
        if (src) {
          tokens.push(
            <img
              key={`${keyPrefix}-img-${partIdx++}`}
              src={src}
              alt={alt}
              className="my-3 max-h-[540px] max-w-full rounded-lg border border-ink-200 bg-white object-contain shadow-2xs"
              loading="lazy"
            />
          );
        } else {
          tokens.push(
            <span
              key={`${keyPrefix}-imgmiss-${partIdx++}`}
              className="inline-block rounded bg-ink-100 px-2 py-0.5 text-xs text-ink-500"
            >
              [Image: {alt}]
            </span>
          );
        }
      }
    } else if (token.startsWith('`')) {
      tokens.push(
        <code
          key={`${keyPrefix}-code-${partIdx++}`}
          className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[12px] text-primary-800"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**')) {
      tokens.push(
        <strong key={`${keyPrefix}-b-${partIdx++}`} className="font-semibold text-ink-900">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*')) {
      tokens.push(
        <em key={`${keyPrefix}-i-${partIdx++}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(token);
      if (m) {
        tokens.push(
          <a
            key={`${keyPrefix}-a-${partIdx++}`}
            href={m[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-primary-700 underline decoration-primary-300 underline-offset-2 hover:text-primary-800"
          >
            {m[1]}
          </a>
        );
      }
    }

    lastIdx = pattern.lastIndex;
  }

  if (lastIdx < normalized.length) {
    tokens.push(
      <Fragment key={`${keyPrefix}-tail-${partIdx++}`}>{normalized.slice(lastIdx)}</Fragment>
    );
  }

  return tokens;
}

function MarkdownBlock({ source, attachments }) {
  const blocks = useMemo(() => {
    const normalized = String(source || '')
      .replace(/\r\n/g, '\n')
      .replace(/(!\[[^\]]*\])\s+\(([^)]+)\)/g, '$1($2)');

    const lines = normalized.split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (/^```/.test(line.trim())) {
        const lang = line.trim().slice(3).trim();
        const codeLines = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          codeLines.push(lines[i]);
          i++;
        }
        i++;
        out.push({ type: 'fence', lang, content: codeLines.join('\n') });
        continue;
      }

      if (/^#{1,6}\s+/.test(line)) {
        const level = line.match(/^(#{1,6})\s+/)[1].length;
        out.push({ type: 'heading', level, content: line.replace(/^#{1,6}\s+/, '') });
        i++;
        continue;
      }

      if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
          i++;
        }
        out.push({ type: 'ul', items });
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
          i++;
        }
        out.push({ type: 'ol', items });
        continue;
      }

      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
        const parseRow = (row) =>
          row
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim());
        const headers = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          rows.push(parseRow(lines[i]));
          i++;
        }
        out.push({ type: 'table', headers, rows });
        continue;
      }

      if (/^>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^>\s?/, ''));
          i++;
        }
        out.push({ type: 'quote', content: quoteLines.join('\n') });
        continue;
      }

      if (/^---+$/.test(line.trim())) {
        out.push({ type: 'hr' });
        i++;
        continue;
      }

      if (line.trim() === '') {
        i++;
        continue;
      }

      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^(```|#{1,6}\s+|>\s?|\s*[-*]\s+|\s*\d+\.\s+|---+$)/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      out.push({ type: 'paragraph', content: paraLines.join('\n') });
    }

    return out;
  }, [source]);

  return (
    <div className="space-y-3 text-sm leading-relaxed text-ink-800">
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          const sizeClass =
            block.level === 1
              ? 'text-xl font-bold text-ink-950 pt-1'
              : block.level === 2
              ? 'text-lg font-bold text-ink-900 pt-1'
              : 'text-base font-semibold text-ink-900';
          return (
            <div key={idx} className={sizeClass}>
              {renderInlineMarkdown(block.content, attachments, `h-${idx}`)}
            </div>
          );
        }
        if (block.type === 'fence') {
          return (
            <pre
              key={idx}
              className="overflow-x-auto rounded-xl border border-ink-800/10 bg-ink-950 p-4 font-mono text-xs leading-relaxed text-ink-100"
            >
              <code>{block.content}</code>
            </pre>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={idx} className="list-disc space-y-1 pl-6">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>{renderInlineMarkdown(item, attachments, `ul-${idx}-${itemIdx}`)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={idx} className="list-decimal space-y-1 pl-6">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>{renderInlineMarkdown(item, attachments, `ol-${idx}-${itemIdx}`)}</li>
              ))}
            </ol>
          );
        }
        if (block.type === 'table') {
          return (
            <div key={idx} className="overflow-x-auto rounded-xl border border-ink-200">
              <table className="min-w-full border-collapse text-left text-xs">
                <thead className="bg-ink-50 font-semibold text-ink-800">
                  <tr>
                    {block.headers.map((h, hIdx) => (
                      <th key={hIdx} className="border-b border-ink-200 px-3 py-2">
                        {renderInlineMarkdown(h, attachments, `th-${idx}-${hIdx}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100 bg-white">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="px-3 py-2 text-ink-700">
                          {renderInlineMarkdown(cell, attachments, `td-${idx}-${rIdx}-${cIdx}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.type === 'quote') {
          return (
            <blockquote
              key={idx}
              className="border-l-4 border-primary-300 bg-primary-50/40 px-4 py-2 text-ink-700"
            >
              {renderInlineMarkdown(block.content, attachments, `q-${idx}`)}
            </blockquote>
          );
        }
        if (block.type === 'hr') {
          return <hr key={idx} className="border-ink-200" />;
        }
        return (
          <p key={idx} className="whitespace-pre-wrap">
            {renderInlineMarkdown(block.content, attachments, `p-${idx}`)}
          </p>
        );
      })}
    </div>
  );
}

function NotebookOutput({ output }) {
  if (output.output_type === 'stream') {
    return (
      <pre
        className={`overflow-x-auto rounded-lg px-3.5 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap ${
          output.name === 'stderr'
            ? 'bg-rose-50 text-rose-900 border border-rose-200'
            : 'bg-ink-50 text-ink-800 border border-ink-100'
        }`}
      >
        {output.text}
      </pre>
    );
  }

  if (output.output_type === 'error') {
    return (
      <div className="overflow-x-auto rounded-lg border border-rose-200 bg-rose-50/80 p-3.5 font-mono text-xs text-rose-900">
        <p className="font-bold">
          {output.ename}: {output.evalue}
        </p>
        {output.traceback?.length > 0 && (
          <pre className="mt-2 whitespace-pre-wrap text-[11px] leading-relaxed text-rose-800">
            {output.traceback.join('\n')}
          </pre>
        )}
      </div>
    );
  }

  const data = output.data || {};
  return (
    <div className="space-y-2.5">
      {data['image/png'] && (
        <img
          src={buildImageDataSrc('image/png', data['image/png'])}
          alt="Notebook plot output"
          className="max-h-[540px] max-w-full rounded-lg border border-ink-200 bg-white p-1"
        />
      )}
      {data['image/jpeg'] && (
        <img
          src={buildImageDataSrc('image/jpeg', data['image/jpeg'])}
          alt="Notebook image output"
          className="max-h-[540px] max-w-full rounded-lg border border-ink-200 bg-white p-1"
        />
      )}
      {data['image/svg+xml'] && (
        <div
          className="max-w-full overflow-x-auto rounded-lg border border-ink-200 bg-white p-2"
          dangerouslySetInnerHTML={{ __html: sanitizeHtmlSnippet(data['image/svg+xml']) }}
        />
      )}
      {data['text/html'] && (
        <div
          className="notebook-html-output overflow-x-auto rounded-lg border border-ink-200 bg-white p-3 text-xs [&_table]:min-w-full [&_table]:border-collapse [&_th]:border [&_th]:border-ink-200 [&_th]:bg-ink-50 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_td]:border [&_td]:border-ink-100 [&_td]:px-2.5 [&_td]:py-1.5"
          dangerouslySetInnerHTML={{ __html: sanitizeHtmlSnippet(data['text/html']) }}
        />
      )}
      {!data['text/html'] && data['text/plain'] && (
        <pre className="overflow-x-auto rounded-lg border border-ink-100 bg-ink-50 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-ink-800 whitespace-pre-wrap">
          {data['text/plain']}
        </pre>
      )}
      {!data['text/html'] && !data['text/plain'] && data['application/json'] && (
        <pre className="overflow-x-auto rounded-lg border border-ink-100 bg-ink-50 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-ink-800 whitespace-pre-wrap">
          {JSON.stringify(data['application/json'], null, 2)}
        </pre>
      )}
    </div>
  );
}

export default function NotebookViewer({ notebook, watermarkEmail = '', watermarkName = '' }) {
  const [collapsedOutputs, setCollapsedOutputs] = useState({});
  const cells = notebook?.cells || [];

  const toggleOutput = (cellId) => {
    setCollapsedOutputs((prev) => ({ ...prev, [cellId]: !prev[cellId] }));
  };

  if (cells.length === 0) {
    return (
      <div className="rounded-2xl border border-ink-200 bg-white p-8 text-center text-sm text-ink-500">
        This notebook contains no cells.
      </div>
    );
  }

  return (
    <div
      className="relative space-y-4 select-none overflow-hidden rounded-2xl"
      onContextMenu={(e) => e.preventDefault()}
    >
      <WatermarkOverlay email={watermarkEmail} name={watermarkName} />
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-200 bg-white px-4 py-2.5 text-xs text-ink-600 shadow-2xs">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-primary-600" />
          <span className="font-semibold text-ink-900">Jupyter Notebook</span>
          <span className="rounded-md bg-primary-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-primary-700">
            {notebook.language || 'python'}
          </span>
        </div>
        <span className="text-ink-500">{cells.length} cells · Protected LMS Resource</span>
      </div>

      {cells.map((cell, idx) => {
        const cellKey = cell.id || `cell-${idx}`;
        if (cell.cell_type === 'markdown' || cell.cell_type === 'heading') {
          return (
            <div
              key={cellKey}
              className="rounded-2xl border border-ink-200/80 bg-white px-5 py-4 shadow-2xs"
            >
              <MarkdownBlock source={cell.source} attachments={cell.attachments} />
            </div>
          );
        }

        const outputs = cell.outputs || [];
        const isOutputCollapsed = Boolean(collapsedOutputs[cellKey]);

        return (
          <div
            key={cellKey}
            className="overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-2xs"
          >
            <div className="flex items-center justify-between border-b border-ink-100 bg-ink-50/70 px-4 py-2 text-[11px] text-ink-500">
              <div className="flex items-center gap-2 font-mono">
                <Code2 className="h-3.5 w-3.5 text-primary-600" />
                <span className="font-semibold text-ink-700">
                  In [{cell.execution_count ?? ' '}]
                </span>
              </div>
              {outputs.length > 0 && (
                <button
                  type="button"
                  onClick={() => toggleOutput(cellKey)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-ink-600 hover:bg-ink-100"
                >
                  {isOutputCollapsed ? (
                    <>
                      <ChevronRight className="h-3 w-3" /> Show output ({outputs.length})
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3 w-3" /> Hide output ({outputs.length})
                    </>
                  )}
                </button>
              )}
            </div>

            {cell.source ? (
              <pre className="overflow-x-auto bg-ink-950 px-4 py-3.5 font-mono text-xs leading-relaxed text-ink-100">
                <code>{cell.source}</code>
              </pre>
            ) : (
              <div className="flex items-center gap-1.5 bg-ink-50 px-4 py-2 text-xs italic text-ink-400">
                <FileText className="h-3.5 w-3.5" /> Empty code cell
              </div>
            )}

            {outputs.length > 0 && !isOutputCollapsed && (
              <div className="space-y-2.5 border-t border-ink-100 bg-white px-4 py-3.5">
                <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-ink-500">
                  <Terminal className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Out [{cell.execution_count ?? ' '}]</span>
                </div>
                {outputs.map((out, oIdx) => (
                  <NotebookOutput key={`${cellKey}-out-${oIdx}`} output={out} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
