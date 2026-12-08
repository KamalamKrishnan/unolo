import { describe, expect, it } from 'vitest';
import { IMPORT_COLUMNS, importTemplate, parseCsv } from './imports.js';
import { pjpInputSchema, routeInputSchema } from './routes.js';

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, CRLF/LF, a BOM and blank lines', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n\n1,\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['1', ''],
    ]);
    expect(parseCsv('"multi\nline",z')).toEqual([['multi\nline', 'z']]);
    expect(parseCsv('')).toEqual([]);
  });

  it('round-trips the templates', () => {
    for (const kind of ['employees', 'clients', 'products'] as const) {
      const [header, example] = parseCsv(importTemplate(kind));
      expect(header).toEqual(IMPORT_COLUMNS[kind].map((c) => c.header));
      expect(example).toHaveLength(header!.length);
    }
  });
});

describe('route and PJP schemas', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  it('rejects duplicate stops and empty routes', () => {
    expect(routeInputSchema.safeParse({ name: 'East', clientIds: [id] }).success).toBe(true);
    expect(routeInputSchema.safeParse({ name: 'East', clientIds: [] }).success).toBe(false);
    expect(routeInputSchema.safeParse({ name: 'East', clientIds: [id, id] }).success).toBe(false);
  });
  it('keeps entries inside the plan, one per day, at most 31 days', () => {
    const base = { employeeId: id, fromDate: '2026-12-01', toDate: '2026-12-03' };
    expect(pjpInputSchema.safeParse({ ...base, entries: [{ date: '2026-12-02', routeId: id }] }).success).toBe(true);
    expect(pjpInputSchema.safeParse({ ...base, entries: [{ date: '2026-12-04', routeId: id }] }).success).toBe(false);
    expect(pjpInputSchema.safeParse({ ...base, entries: [{ date: '2026-12-02', routeId: id }, { date: '2026-12-02', routeId: id }] }).success).toBe(false);
    expect(pjpInputSchema.safeParse({ ...base, toDate: '2027-01-01', entries: [{ date: '2026-12-02', routeId: id }] }).success).toBe(false);
  });
});
