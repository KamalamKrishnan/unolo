/**
 * Shared file storage (database-backed: no external storage provider is configured).
 * Upload → draft (only its uploader can use it) → attached to a record → served by GET /files/:id
 * after checking that the caller may see that record. Types come from the file's bytes, never the
 * declared type.
 */
import { createHash } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';
import { FILE_RULES, fileUrl, type FilePurpose, type FileType, type StoredFileDTO } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { badRequest, notFound, tooManyRequests } from '../../utils/errors.js';
import { employeeScope } from '../attendance/engine.js';
import { logger } from '../../utils/logger.js';

/** The file type from its first bytes. */
export function sniffFileType(b: Buffer): FileType | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

export const safeFileName = (name: string) => name.replace(/[\\/\u0000-\u001f\u007f"]/g, '_').slice(0, 120);

/** Decodes a base64 data URL; the declared media type is ignored. */
export function decodeDataUrl(dataUrl: string): Buffer | null {
  const m = /^data:[\w.+/-]{1,100};base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  return m ? Buffer.from(m[1]!, 'base64') : null;
}

export const DRAFT_TTL_MS = 24 * 3_600_000;
export const MAX_DRAFTS_PER_USER = 20;
type EntityType = 'leave' | 'product' | 'task';

const hasPermission = (auth: AuthContext, p: string) => auth.session.user.permissions.includes(p as never);

const dto = (f: { id: string; name: string; mime: string; size: number }): StoredFileDTO => ({ id: f.id, name: f.name, mime: f.mime as FileType, size: f.size, url: fileUrl(f.id) });

export async function storeFile(auth: AuthContext, purpose: FilePurpose, name: string, buf: Buffer | null): Promise<StoredFileDTO> {
  const rule = FILE_RULES[purpose];
  if (!buf) throw badRequest(`Attach a ${rule.label} file.`, { file: rule.label });
  if (!buf.length) throw badRequest('The file is empty.', { file: 'The file is empty' });
  if (buf.length > rule.maxBytes) throw badRequest(`The file is too large (${rule.label}).`, { file: rule.label });
  const mime = sniffFileType(buf);
  if (!mime || !rule.types.includes(mime)) throw badRequest(`Attach a ${rule.label} file.`, { file: rule.label });
  await prisma.storedFile.deleteMany({ where: { companyId: auth.companyId, entityId: null, createdAt: { lt: new Date(Date.now() - DRAFT_TTL_MS) } } });
  if ((await prisma.storedFile.count({ where: { uploadedById: auth.userId, entityId: null } })) >= MAX_DRAFTS_PER_USER) throw tooManyRequests('Too many uploaded files are waiting to be used. Save or discard your form first.');
  const row = await prisma.storedFile.create({
    data: { companyId: auth.companyId, uploadedById: auth.userId, purpose, name: safeFileName(name), mime, size: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), bytes: new Uint8Array(buf) },
    select: { id: true, name: true, mime: true, size: true },
  });
  return dto(row);
}

/**
 * Attaches files to a record inside its transaction: the ids must be this caller's drafts of the
 * right purpose, or already attached to the same record. Files of the record that are not listed are deleted.
 */
export async function setAttachedFiles(tx: Prisma.TransactionClient, auth: AuthContext, purposes: FilePurpose[], entity: { type: EntityType; id: string }, ids: string[], opts: { field?: string; replace?: boolean } = {}) {
  const unique = [...new Set(ids)];
  if (unique.length) {
    const ok = await tx.storedFile.count({
      where: {
        id: { in: unique },
        companyId: auth.companyId,
        purpose: { in: purposes },
        OR: [{ entityId: null, uploadedById: auth.userId }, { entityType: entity.type, entityId: entity.id }],
      },
    });
    if (ok !== unique.length) throw badRequest('Some files are no longer available. Upload them again.', { [opts.field ?? 'attachmentIds']: 'Upload the files again' });
    await tx.storedFile.updateMany({ where: { id: { in: unique }, entityId: null }, data: { entityType: entity.type, entityId: entity.id, attachedAt: new Date() } });
  }
  if (opts.replace !== false) await tx.storedFile.deleteMany({ where: { companyId: auth.companyId, entityType: entity.type, entityId: entity.id, purpose: { in: purposes }, id: { notIn: unique } } });
}

export async function filesOf(entityType: EntityType, entityIds: string[], purposes?: FilePurpose[]) {
  if (!entityIds.length) return new Map<string, StoredFileDTO[]>();
  const rows = await prisma.storedFile.findMany({
    where: { entityType, entityId: { in: entityIds }, ...(purposes ? { purpose: { in: purposes } } : {}) },
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true, mime: true, size: true, entityId: true },
  });
  const map = new Map<string, StoredFileDTO[]>();
  for (const r of rows) (map.get(r.entityId!) ?? map.set(r.entityId!, []).get(r.entityId!)!).push(dto(r));
  return map;
}

/** Whether the caller may see the record a file belongs to. */
async function canSee(auth: AuthContext, f: { entityType: string | null; entityId: string | null; uploadedById: string | null }) {
  if (!f.entityId) return f.uploadedById === auth.userId;
  switch (f.entityType) {
    case 'leave':
      return hasPermission(auth, 'leaves:view') && !!(await prisma.leaveRequest.findFirst({ where: { id: f.entityId, companyId: auth.companyId, employee: employeeScope(auth) }, select: { id: true } }));
    case 'product':
      return hasPermission(auth, 'orders:view');
    case 'task': {
      if (!hasPermission(auth, 'tasks:view')) return false;
      const { taskScope } = await import('../tasks/tasks.service.js');
      const scope = await taskScope(auth);
      return !!(await prisma.task.findFirst({ where: { AND: [scope.where, { id: f.entityId }] }, select: { id: true } }));
    }
    default:
      return false;
  }
}

/** Deletes drafts never attached to a record (abandoned forms) across all companies. */
export async function cleanupDraftFiles(now = new Date()) {
  const { count } = await prisma.storedFile.deleteMany({ where: { entityId: null, createdAt: { lt: new Date(now.getTime() - DRAFT_TTL_MS) } } });
  return count;
}

let draftTimer: NodeJS.Timeout | null = null;
export function startDraftFileCleanup(intervalMs = 60 * 60_000) {
  if (draftTimer) return;
  draftTimer = setInterval(() => void cleanupDraftFiles().catch((err) => logger.error({ err }, 'draft file clean-up failed')), intervalMs);
  draftTimer.unref();
}
export function stopDraftFileCleanup() {
  if (draftTimer) clearInterval(draftTimer);
  draftTimer = null;
}

/** For GET /files/:id: 404 for anything the caller may not see (no existence leak). */
export async function readFile(auth: AuthContext, id: string) {
  const f = await prisma.storedFile.findFirst({ where: { id, companyId: auth.companyId } });
  if (!f || !(await canSee(auth, f))) throw notFound('File not found.');
  return f;
}
