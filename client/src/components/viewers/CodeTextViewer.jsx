import { useMemo } from 'react';
import { FileCode } from 'lucide-react';
import WatermarkOverlay from './WatermarkOverlay.jsx';

const KEYWORDS_BY_LANG = {
  python: new Set([
    'def', 'class', 'import', 'from', 'as', 'return', 'if', 'elif', 'else', 'for', 'while',
    'try', 'except', 'finally', 'with', 'lambda', 'yield', 'pass', 'break', 'continue',
    'True', 'False', 'None', 'and', 'or', 'not', 'in', 'is', 'raise', 'async', 'await',
  ]),
  javascript: new Set([
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch',
    'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'new', 'class',
    'extends', 'import', 'export', 'from', 'default', 'async', 'await', 'true', 'false', 'null', 'undefined',
  ]),
  typescript: new Set([
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch',
    'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'new', 'class',
    'extends', 'implements', 'interface', 'type', 'import', 'export', 'from', 'default',
    'async', 'await', 'true', 'false', 'null', 'undefined',
  ]),
  sql: new Set([
    'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'FULL', 'ON',
    'GROUP', 'BY', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET', 'INSERT', 'INTO', 'VALUES',
    'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE', 'ALTER', 'DROP', 'AS', 'AND', 'OR',
    'NOT', 'NULL', 'IS', 'IN', 'EXISTS', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'DISTINCT',
    'UNION', 'ALL', 'WITH', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX',
  ]),
};

function highlightLine(line, language) {
  const kwSet = KEYWORDS_BY_LANG[language];
  if (!kwSet) return line;

  const trimmed = line.trimStart();
  if (
    (language === 'python' && trimmed.startsWith('#')) ||
    (language === 'sql' && trimmed.startsWith('--')) ||
    ((language === 'javascript' || language === 'typescript') && trimmed.startsWith('//'))
  ) {
    return <span className="text-emerald-600/90 italic">{line}</span>;
  }

  const parts = line.split(/(\s+|[(),.;:{}\[\]=+\-*/<>!]+)/);
  return parts.map((part, idx) => {
    if (!part) return null;
    const isSql = language === 'sql';
    if (kwSet.has(isSql ? part.toUpperCase() : part)) {
      return (
        <span key={idx} className="font-semibold text-primary-700">
          {part}
        </span>
      );
    }
    if (/^(".*"|'.*')$/.test(part)) {
      return (
        <span key={idx} className="text-amber-700">
          {part}
        </span>
      );
    }
    if (/^\d+(?:\.\d+)?$/.test(part)) {
      return (
        <span key={idx} className="text-violet-700">
          {part}
        </span>
      );
    }
    return part;
  });
}

/**
 * Read-only in-portal code / TXT viewer with line numbers, lightweight syntax coloring,
 * disabled context menu, and student email watermark overlay.
 */
export default function CodeTextViewer({
  content = '',
  language = 'text',
  docLabel = 'Text / Code',
  title = 'Source File',
  watermarkEmail = '',
  watermarkName = '',
}) {
  const lines = useMemo(() => String(content ?? '').replace(/\r\n/g, '\n').split('\n'), [content]);

  return (
    <div
      className="relative flex flex-1 flex-col overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-xs select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 bg-ink-50 px-4 py-2.5 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <FileCode className="h-4 w-4 text-indigo-600 shrink-0" />
          <span className="truncate font-semibold text-ink-900">{title}</span>
          <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200">
            {docLabel}
          </span>
        </div>
        <span className="text-[11px] font-medium text-ink-500 tabular-nums">
          {lines.length.toLocaleString('en-IN')} lines · View Only
        </span>
      </div>

      <div className="relative max-h-[calc(100vh-13rem)] min-h-[420px] overflow-auto bg-white">
        <WatermarkOverlay email={watermarkEmail} name={watermarkName} />
        <table className="relative z-0 w-full border-collapse font-mono text-xs leading-6">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="hover:bg-ink-50/70">
                <td className="w-12 select-none border-r border-ink-100 bg-ink-50/60 px-3 text-right text-[11px] text-ink-400 tabular-nums align-top">
                  {idx + 1}
                </td>
                <td className="whitespace-pre-wrap break-words px-4 text-ink-800">
                  {line ? highlightLine(line, language) : ' '}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
