import { Router, type Request, type Response } from 'express';
import { fileUploadSchema, type FilePurpose, type FileUploadInput, type Permission } from '@fieldops/shared';
import { requireAuth } from '../middleware/auth.js';
import { idParam, validateBody } from '../middleware/common.js';
import { forbidden, unauthorized } from '../utils/errors.js';
import { decodeDataUrl, readFile, storeFile } from '../services/files/files.service.js';

/**
 * Shared file storage. POST /files uploads a draft for a purpose (the caller needs the permission that
 * uses it); GET /files/:id serves a file only to someone who may see the record it is attached to.
 */
export const filesRouter = Router();

/** Who may upload for each purpose (any of the listed permissions). */
const UPLOAD_PERMISSIONS: Record<FilePurpose, Permission[]> = {
  leave_attachment: ['leaves:create'],
  product_image: ['orders:edit'],
  task_photo: ['tasks:create', 'tasks:edit'],
  task_file: ['tasks:create', 'tasks:edit'],
};

filesRouter.post('/files', requireAuth, validateBody(fileUploadSchema), async (req: Request, res: Response) => {
  if (!req.auth) throw unauthorized();
  if (req.auth.apiKeyId) throw forbidden('API keys cannot upload files.');
  const input = req.body as FileUploadInput;
  if (!UPLOAD_PERMISSIONS[input.purpose].some((p) => req.auth!.session.user.permissions.includes(p))) throw forbidden();
  res.status(201).json(await storeFile(req.auth, input.purpose, input.name, decodeDataUrl(input.dataUrl)));
});

filesRouter.get('/files/:id', requireAuth, async (req: Request, res: Response) => {
  if (!req.auth) throw unauthorized();
  const f = await readFile(req.auth, idParam(req));
  // Types are sniffed on upload. Images get a sandbox; PDFs can't render under one and run no page script.
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (f.mime === 'application/pdf') res.removeHeader('Content-Security-Policy');
  else res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.send(Buffer.from(f.bytes));
});
