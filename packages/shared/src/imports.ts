import { z } from 'zod';
import type { Permission } from './permissions.js';

/**
 * CSV imports (Organization → Employees, Clients & Sites → Clients, Order → Products).
 * The file is checked row by row first (dry run, nothing saved); importing saves only when every
 * row is valid, so a file is never half-imported because of a bad row.
 */
export const IMPORT_KINDS = ['employees', 'clients', 'products'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const MAX_IMPORT_ROWS = 500;
/** About 1 MB of CSV text. */
export const MAX_IMPORT_CHARS = 1_000_000;

export interface ImportColumn {
  key: string;
  header: string;
  required: boolean;
  hint: string;
  example: string;
}

const col = (key: string, header: string, required: boolean, hint: string, example: string): ImportColumn => ({ key, header, required, hint, example });
const YES_NO = 'Yes or No';

/** Template columns; headers are matched case-insensitively, in any order. Values are synthetic examples. */
export const IMPORT_COLUMNS: Record<ImportKind, ImportColumn[]> = {
  employees: [
    col('firstName', 'First Name', true, 'Up to 45 characters', 'Asha'),
    col('lastName', 'Last Name', true, 'Up to 45 characters', 'Verma'),
    col('email', 'Email', true, 'Unique within the company', 'asha.verma@example.com'),
    col('countryCode', 'Country Code', true, 'For example +91', '+91'),
    col('phone', 'Phone', true, '6–15 digits', '9000000001'),
    col('reportingManagerEmail', 'Reporting Manager Email', true, 'Email of an existing admin or employee login', 'manager@example.com'),
    col('internalId', 'Employee ID', false, 'Your own ID; unique', 'EMP-001'),
    col('team', 'Team', false, 'Name of an existing team', 'North'),
    col('designation', 'Designation', false, 'Name of an existing designation', 'Sales Executive'),
    col('joiningDate', 'Joining Date', false, 'YYYY-MM-DD', '2026-01-15'),
    col('active', 'Active', false, `${YES_NO}; default Yes`, 'Yes'),
  ],
  clients: [
    col('name', 'Client Name', true, '2–100 characters', 'Sunrise Traders'),
    col('code', 'Client ID', false, 'Your own ID; unique', 'CL-001'),
    col('contactName', 'Contact Name', true, '2–60 characters', 'Ravi Kumar'),
    col('countryCode', 'Country Code', false, 'For example +91; needed with a contact number', '+91'),
    col('contactNumber', 'Contact Number', false, '6–15 digits', '9000000002'),
    col('email', 'Email', false, '', 'contact@example.com'),
    col('address', 'Address', false, 'Up to 255 characters', '12 Market Road'),
    col('city', 'City', false, '', 'Pune'),
    col('state', 'State', false, '', 'Maharashtra'),
    col('country', 'Country', false, '', 'India'),
    col('pincode', 'Pincode', false, '', '411001'),
    col('lat', 'Latitude', false, 'Decimal degrees; give both or neither', '18.5204'),
    col('lng', 'Longitude', false, 'Decimal degrees', '73.8567'),
    col('radius', 'Radius (m)', false, 'Site radius in metres', '100'),
    col('category', 'Category', false, '', 'Retail'),
    col('description', 'Description', false, 'Up to 500 characters', ''),
  ],
  products: [
    col('name', 'SKU Name', true, 'Up to 100 characters', 'Green Tea 250g'),
    col('code', 'SKU ID', true, 'Unique', 'SKU-001'),
    col('description', 'SKU Description', false, 'Up to 500 characters', ''),
    col('category', 'Category', false, '', 'Beverages'),
    col('listPrice', 'List Price', true, 'Per unit, before tax', '120.00'),
    col('taxPct', 'Tax %', false, 'Leave empty when no tax applies', '5'),
    col('maxDiscountPct', 'Max Discount %', false, 'Leave empty when no discount is allowed', '10'),
  ],
};

export const IMPORT_LABELS: Record<ImportKind, { title: string; noun: string; permission: Permission }> = {
  employees: { title: 'Import Employees', noun: 'employees', permission: 'organization:create' },
  clients: { title: 'Import Clients', noun: 'clients', permission: 'clients:create' },
  products: { title: 'Import Products', noun: 'products', permission: 'orders:edit' },
};

export const importRequestSchema = z.object({
  csv: z.string().min(1, 'Choose a CSV file').max(MAX_IMPORT_CHARS, 'The file is too large (about 1 MB at most)'),
  /** Check only; nothing is saved. */
  dryRun: z.boolean().default(true),
});
export type ImportRequest = z.input<typeof importRequestSchema>;

export interface ImportRowError {
  /** 1-based data row (the header is row 0). */
  row: number;
  column: string | null;
  message: string;
}

export interface ImportResultDTO {
  kind: ImportKind;
  dryRun: boolean;
  total: number;
  valid: number;
  created: number;
  errors: ImportRowError[];
  /** The first rows as read, for a preview. */
  preview: Record<string, string>[];
}

/** CSV template (header plus one synthetic example row). */
export function importTemplate(kind: ImportKind) {
  const cols = IMPORT_COLUMNS[kind];
  const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return `${cols.map((c) => cell(c.header)).join(',')}\r\n${cols.map((c) => cell(c.example)).join(',')}\r\n`;
}

/**
 * Parses CSV text (RFC 4180: quoted fields, doubled quotes, CRLF or LF). A leading BOM is ignored and
 * blank lines are skipped.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const endRow = () => {
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    row = [];
    field = '';
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      endRow();
    } else field += ch;
  }
  if (field !== '' || row.length) endRow();
  return rows;
}
