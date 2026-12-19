'use client';

import type { ReactNode } from 'react';

export type DataColumn = string | { label: string; className?: string };

// A row is either plain cells, or cells plus an optional full-width detail
// row (used for inline confirmations like resend/delete so the confirm UI
// is never squeezed into a narrow actions cell).
export type DataRow = ReactNode[] | { cells: ReactNode[]; detail?: ReactNode; className?: string };

export const columnLabel = (col: DataColumn) => (typeof col === 'string' ? col : col.label);
const columnClass = (col: DataColumn) => (typeof col === 'string' ? '' : (col.className ?? ''));

export function DataTable({
  headers,
  rows,
  empty,
  maxHeight = '65vh',
  minTableWidth = 'min-w-[420px]',
}: {
  headers: DataColumn[];
  rows: DataRow[];
  empty: string;
  maxHeight?: string;
  // Keep columns readable on phones: the wrapper scrolls horizontally
  // instead of squeezing every column into a word-per-line strip.
  minTableWidth?: string;
}) {
  return (
    <div
      className="overflow-auto rounded-lg border border-surface-border"
      style={maxHeight ? { maxHeight } : undefined}
    >
      <table className={`w-full ${minTableWidth} divide-y divide-surface-border text-sm`}>
        <thead className="sticky top-0 z-10 bg-surface-hover">
          <tr>
            {headers.map((h) => (
              <th
                key={columnLabel(h)}
                className={`px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-sc-dim ${columnClass(h)}`}
              >
                {columnLabel(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-surface-border">
          {rows.length ? (
            rows.map((row, index) => {
              const cells = Array.isArray(row) ? row : row.cells;
              const detail = Array.isArray(row) ? undefined : row.detail;
              const rowClass = Array.isArray(row) ? undefined : row.className;
              return [
                <tr
                  key={`r-${index}`}
                  className={`transition-colors hover:bg-surface-hover/40 ${rowClass ?? ''}`}
                >
                  {cells.map((cell, cellIndex) => (
                    <td
                      key={cellIndex}
                      className={`break-words px-3 py-2.5 align-top text-sc-muted ${columnClass(headers[cellIndex] ?? '')}`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>,
                detail ? (
                  <tr key={`d-${index}`} className="bg-surface-hover/20">
                    <td colSpan={headers.length} className="px-3 py-2.5">
                      {detail}
                    </td>
                  </tr>
                ) : null,
              ];
            })
          ) : (
            <tr>
              <td colSpan={headers.length} className="px-3 py-8 text-center text-sm text-sc-dim">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// Compact button for a table cell; keeps action columns narrow.
export function RowAction({
  label,
  icon,
  onClick,
  disabled = false,
  danger = false,
  active = false,
}: {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={`inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors focus:outline-none focus:ring-2 disabled:opacity-40 ${
        danger
          ? 'border-red-500/20 text-red-300 hover:bg-red-500/10 focus:ring-red-400'
          : active
            ? 'border-brand-500/40 bg-brand-500/10 text-brand-200 focus:ring-brand-500'
            : 'border-surface-border text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:ring-brand-500'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}
