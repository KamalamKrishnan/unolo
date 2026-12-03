/** One CSV cell, with spreadsheet-formula neutralising (CSV injection). Plain phone numbers like "+91 98765 43210" are kept. */
export const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^\+?\d[\d\s-]*$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV document with a BOM so Excel opens UTF-8 names correctly. */
export const toCsv = (header: string[], rows: unknown[][]) =>
  '﻿' + [header.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
