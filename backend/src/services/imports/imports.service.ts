/**
 * CSV imports for employees, clients and products. Rows are mapped to the same input schemas as the
 * forms and saved through the same services, so every rule of the form applies. Nothing is saved
 * unless every row passes (dry run first; an import re-checks before saving).
 */
import {
  IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
  clientInputSchema,
  employeeInputSchema,
  parseCsv,
  productInputSchema,
  type ImportKind,
  type ImportResultDTO,
  type ImportRowError,
} from '@fieldops/shared';
import type { z } from 'zod';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { AppError, forbidden } from '../../utils/errors.js';
import type { ClientInfo } from '../audit.js';
import { createEmployee } from '../organization/employees.service.js';
import { createClient } from '../clients/clients.service.js';
import { createProduct } from '../orders/products.service.js';

type Raw = Record<string, string>;
interface Prepared {
  row: number;
  input: unknown;
}

const PREVIEW_ROWS = 20;
const yesNo = (v: string, dflt: boolean) => {
  const s = v.trim().toLowerCase();
  if (!s) return dflt;
  if (['yes', 'y', 'true', '1'].includes(s)) return true;
  if (['no', 'n', 'false', '0'].includes(s)) return false;
  return null;
};
const num = (v: string) => (v.trim() === '' ? null : Number(v.trim()));
const blank = (v: string | undefined) => (v ?? '').trim();

/** Header text → column key (by header or key, case-insensitive). */
function mapHeader(kind: ImportKind, header: string[]) {
  const cols = IMPORT_COLUMNS[kind];
  const errors: ImportRowError[] = [];
  const keys = header.map((h) => {
    const t = h.trim().toLowerCase().replace(/\s*\*$/, '');
    return cols.find((c) => c.header.toLowerCase() === t || c.key.toLowerCase() === t)?.key ?? null;
  });
  for (const c of cols) if (c.required && !keys.includes(c.key)) errors.push({ row: 0, column: c.header, message: `Missing column “${c.header}”` });
  const seen = new Set<string>();
  keys.forEach((k, i) => {
    if (k && seen.has(k)) errors.push({ row: 0, column: header[i]!, message: `Column “${header[i]}” appears twice` });
    if (k) seen.add(k);
  });
  return { keys, errors };
}

const headerOf = (kind: ImportKind, key: string) => IMPORT_COLUMNS[kind].find((c) => c.key === key)?.header ?? null;

/** Zod issues → row errors on the template's column names. */
function issuesToErrors(kind: ImportKind, row: number, err: z.ZodError, alias: Record<string, string> = {}): ImportRowError[] {
  return err.issues.map((i) => {
    const field = String(i.path[0] ?? '');
    return { row, column: headerOf(kind, alias[field] ?? field), message: i.message };
  });
}

/* ---------- Per kind: build form inputs from rows ---------- */

async function prepareEmployees(auth: AuthContext, rows: Raw[], errors: ImportRowError[]): Promise<Prepared[]> {
  const [teams, designations, managers, existing] = await Promise.all([
    prisma.team.findMany({ where: { companyId: auth.companyId }, select: { id: true, name: true } }),
    prisma.designation.findMany({ where: { companyId: auth.companyId }, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { companyId: auth.companyId, deletedAt: null, active: true }, select: { id: true, emailNormalized: true } }),
    prisma.employee.findMany({ where: { companyId: auth.companyId, deletedAt: null }, select: { emailNormalized: true, internalId: true } }),
  ]);
  const byName = (list: { id: string; name: string }[]) => new Map(list.map((x) => [x.name.trim().toLowerCase(), x.id]));
  const teamIds = byName(teams);
  const designationIds = byName(designations);
  const managerIds = new Map(managers.map((m) => [m.emailNormalized, m.id]));
  const takenEmails = new Set(existing.map((e) => e.emailNormalized));
  const takenIds = new Set(existing.map((e) => e.internalId?.toLowerCase()).filter(Boolean));
  const fileEmails = new Map<string, number>();
  const fileIds = new Map<string, number>();
  const out: Prepared[] = [];
  rows.forEach((r, i) => {
    const row = i + 1;
    const errs: ImportRowError[] = [];
    const err = (key: string, message: string) => errs.push({ row, column: headerOf('employees', key), message });
    const managerEmail = blank(r.reportingManagerEmail).toLowerCase();
    const reportingManagerId = managerIds.get(managerEmail);
    if (!managerEmail) err('reportingManagerEmail', 'Reporting manager email is required');
    else if (!reportingManagerId) err('reportingManagerEmail', 'No active login with this email');
    const team = blank(r.team);
    const teamId = team ? teamIds.get(team.toLowerCase()) : null;
    if (team && !teamId) err('team', `No team named “${team}”`);
    const designation = blank(r.designation);
    const designationId = designation ? designationIds.get(designation.toLowerCase()) : null;
    if (designation && !designationId) err('designation', `No designation named “${designation}”`);
    const active = yesNo(r.active ?? '', true);
    if (active === null) err('active', 'Use Yes or No');
    const input = {
      firstName: blank(r.firstName),
      lastName: blank(r.lastName),
      email: blank(r.email),
      countryCode: blank(r.countryCode),
      phone: blank(r.phone),
      // A missing manager is already reported above; the placeholder keeps the schema from repeating it.
      reportingManagerId: reportingManagerId ?? '00000000-0000-4000-8000-000000000000',
      internalId: blank(r.internalId) || null,
      teamId: teamId ?? null,
      designationId: designationId ?? null,
      joiningDate: blank(r.joiningDate) || null,
      active: active ?? true,
      customFields: {},
      // Inferred: logins (and their invite links) are turned on per employee after the import.
      loginAccess: false,
    };
    const parsed = employeeInputSchema.safeParse(input);
    if (!parsed.success) errs.push(...issuesToErrors('employees', row, parsed.error, { reportingManagerId: 'reportingManagerEmail', teamId: 'team', designationId: 'designation' }));
    const email = input.email.toLowerCase();
    if (email) {
      if (takenEmails.has(email)) err('email', 'Another employee already uses this email');
      else if (fileEmails.has(email)) err('email', `Same email as row ${fileEmails.get(email)}`);
      fileEmails.set(email, fileEmails.get(email) ?? row);
    }
    const iid = input.internalId?.toLowerCase();
    if (iid) {
      if (takenIds.has(iid)) err('internalId', 'Another employee already uses this ID');
      else if (fileIds.has(iid)) err('internalId', `Same Employee ID as row ${fileIds.get(iid)}`);
      fileIds.set(iid, fileIds.get(iid) ?? row);
    }
    if (errs.length) errors.push(...errs);
    else if (parsed.success) out.push({ row, input: parsed.data });
  });
  return out;
}

async function prepareClients(auth: AuthContext, rows: Raw[], errors: ImportRowError[]): Promise<Prepared[]> {
  const existing = await prisma.client.findMany({ where: { companyId: auth.companyId, deletedAt: null, code: { not: null } }, select: { code: true } });
  const taken = new Set(existing.map((c) => c.code!.toLowerCase()));
  const inFile = new Map<string, number>();
  const out: Prepared[] = [];
  rows.forEach((r, i) => {
    const row = i + 1;
    const errs: ImportRowError[] = [];
    const radius = num(r.radius ?? '');
    const input = {
      name: blank(r.name),
      code: blank(r.code) || null,
      visibility: 'everyone' as const,
      contactName: blank(r.contactName),
      countryCode: blank(r.countryCode) || null,
      contactNumber: blank(r.contactNumber) || null,
      email: blank(r.email) || null,
      address: blank(r.address) || null,
      city: blank(r.city) || null,
      state: blank(r.state) || null,
      country: blank(r.country) || null,
      pincode: blank(r.pincode) || null,
      lat: num(r.lat ?? ''),
      lng: num(r.lng ?? ''),
      ...(radius === null ? {} : { radius }),
      category: blank(r.category) || null,
      description: blank(r.description) || null,
    };
    const parsed = clientInputSchema.safeParse(input);
    if (!parsed.success) errs.push(...issuesToErrors('clients', row, parsed.error));
    const code = input.code?.toLowerCase();
    if (code) {
      if (taken.has(code)) errs.push({ row, column: headerOf('clients', 'code'), message: 'Already used by another client' });
      else if (inFile.has(code)) errs.push({ row, column: headerOf('clients', 'code'), message: `Same Client ID as row ${inFile.get(code)}` });
      inFile.set(code, inFile.get(code) ?? row);
    }
    if (errs.length) errors.push(...errs);
    else if (parsed.success) out.push({ row, input: parsed.data });
  });
  return out;
}

async function prepareProducts(auth: AuthContext, rows: Raw[], errors: ImportRowError[]): Promise<Prepared[]> {
  const existing = await prisma.product.findMany({ where: { companyId: auth.companyId, deletedAt: null }, select: { code: true } });
  const taken = new Set(existing.map((p) => p.code.toLowerCase()));
  const inFile = new Map<string, number>();
  const out: Prepared[] = [];
  rows.forEach((r, i) => {
    const row = i + 1;
    const errs: ImportRowError[] = [];
    const taxPct = blank(r.taxPct);
    const maxDiscountPct = blank(r.maxDiscountPct);
    const input = {
      name: blank(r.name),
      code: blank(r.code),
      description: blank(r.description) || null,
      category: blank(r.category) || null,
      listPrice: blank(r.listPrice),
      taxApplicable: taxPct !== '' && Number(taxPct) !== 0,
      taxPct: taxPct || null,
      discountApplicable: maxDiscountPct !== '' && Number(maxDiscountPct) !== 0,
      maxDiscountPct: maxDiscountPct || null,
    };
    const parsed = productInputSchema.safeParse(input);
    if (!parsed.success) errs.push(...issuesToErrors('products', row, parsed.error));
    const code = input.code.toLowerCase();
    if (code) {
      if (taken.has(code)) errs.push({ row, column: headerOf('products', 'code'), message: 'Already used by another product' });
      else if (inFile.has(code)) errs.push({ row, column: headerOf('products', 'code'), message: `Same SKU ID as row ${inFile.get(code)}` });
      inFile.set(code, inFile.get(code) ?? row);
    }
    if (errs.length) errors.push(...errs);
    else if (parsed.success) out.push({ row, input: parsed.data });
  });
  return out;
}

const PREPARE = { employees: prepareEmployees, clients: prepareClients, products: prepareProducts };

async function save(kind: ImportKind, auth: AuthContext, input: unknown, client: ClientInfo) {
  switch (kind) {
    case 'employees':
      return createEmployee(auth.companyId, input as z.output<typeof employeeInputSchema>, auth.userId, client);
    case 'clients':
      return createClient(auth, input as z.output<typeof clientInputSchema>);
    case 'products':
      return createProduct(auth, input as z.output<typeof productInputSchema>);
  }
}

export async function runImport(auth: AuthContext, kind: ImportKind, csv: string, dryRun: boolean, client: ClientInfo): Promise<ImportResultDTO> {
  if (auth.apiKeyId) throw forbidden('API keys cannot import files.');
  const result: ImportResultDTO = { kind, dryRun, total: 0, valid: 0, created: 0, errors: [], preview: [] };
  const table = parseCsv(csv);
  if (!table.length) return { ...result, errors: [{ row: 0, column: null, message: 'The file is empty' }] };
  const [header, ...body] = table;
  const { keys, errors } = mapHeader(kind, header!);
  result.total = body.length;
  if (errors.length) return { ...result, errors };
  if (!body.length) return { ...result, errors: [{ row: 0, column: null, message: 'The file has no data rows' }] };
  if (body.length > MAX_IMPORT_ROWS) return { ...result, errors: [{ row: 0, column: null, message: `At most ${MAX_IMPORT_ROWS} rows per file (this one has ${body.length})` }] };
  const rows: Raw[] = body.map((cells) => Object.fromEntries(keys.flatMap((k, i) => (k ? [[k, cells[i] ?? '']] : []))));
  result.preview = rows.slice(0, PREVIEW_ROWS);
  const prepared = await PREPARE[kind](auth, rows, result.errors);
  result.valid = prepared.length;
  if (dryRun || result.errors.length) return result;
  // Saved one by one through the form's service; a row that fails now (e.g. a clash created meanwhile) is reported.
  for (const p of prepared) {
    try {
      await save(kind, auth, p.input, client);
      result.created++;
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      const field = e.fields ? Object.keys(e.fields)[0] : undefined;
      result.errors.push({ row: p.row, column: field ? headerOf(kind, field) : null, message: field ? e.fields![field]! : e.message });
    }
  }
  return result;
}
