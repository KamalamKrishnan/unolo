import { Router, type Request, type Response } from 'express';
import { IMPORT_KINDS, IMPORT_LABELS, importRequestSchema, importTemplate, type ImportKind } from '@fieldops/shared';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/common.js';
import { forbidden, notFound, unauthorized } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import { runImport } from '../services/imports/imports.service.js';

/**
 * CSV imports. GET /imports/:kind/template downloads the template; POST /imports/:kind checks
 * (dryRun) or imports a file. Each kind needs the permission that creates that record.
 */
export const importsRouter = Router();

function kindOf(req: Request): ImportKind {
  const k = req.params.kind as ImportKind;
  if (!IMPORT_KINDS.includes(k)) throw notFound();
  if (!req.auth) throw unauthorized();
  if (!req.auth.session.user.permissions.includes(IMPORT_LABELS[k].permission)) throw forbidden();
  return k;
}

importsRouter.get('/imports/:kind/template', requireAuth, (req: Request, res: Response) => {
  const kind = kindOf(req);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${kind}-import-template.csv"`);
  res.send(importTemplate(kind));
});

importsRouter.post('/imports/:kind', requireAuth, validateBody(importRequestSchema), async (req: Request, res: Response) => {
  const kind = kindOf(req);
  const { csv, dryRun } = req.body as { csv: string; dryRun: boolean };
  const client = { ip: req.ip, userAgent: req.get('user-agent') ?? undefined };
  const r = await runImport(req.auth!, kind, csv, dryRun, client);
  if (!dryRun) await audit(`import.${kind}`, { userId: req.auth!.userId, companyId: req.auth!.companyId, meta: { total: r.total, created: r.created, errors: r.errors.length } }, client);
  res.json(r);
});
