import { LOGO_MAX_BYTES, LOGO_MAX_PX, type AccountSettingsDTO, type AccountSettingsInput, type ModuleKey } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { AppError, notFound } from '../../utils/errors.js';
import { audit, type ClientInfo } from '../audit.js';

/** Accepts any IANA zone the runtime can use, including aliases (Asia/Kolkata and Asia/Calcutta). */
function isValidTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

export const logoUrlFor = (c: { logoUpdatedAt: Date | null; logo?: unknown }) => (c.logoUpdatedAt ? `/api/v1/settings/logo?v=${c.logoUpdatedAt.getTime()}` : null);

export async function getAccount(companyId: string): Promise<AccountSettingsDTO> {
  const c = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true, plan: true, timezone: true, currency: true, displayInCompanyTz: true, logoUpdatedAt: true } });
  if (!c) throw notFound();
  return { name: c.name, plan: c.plan, timezone: c.timezone, currency: c.currency, displayInCompanyTz: c.displayInCompanyTz, logoUrl: logoUrlFor(c) };
}

export async function updateAccount(companyId: string, input: AccountSettingsInput, actorId: string, client: ClientInfo) {
  if (!isValidTimezone(input.timezone)) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown timezone.', { timezone: 'Choose a timezone from the list' });
  if (!CURRENCIES.has(input.currency)) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown currency.', { currency: 'Choose a currency from the list' });
  await prisma.company.update({ where: { id: companyId }, data: { timezone: input.timezone, currency: input.currency, displayInCompanyTz: input.displayInCompanyTz } });
  await audit('settings.account_updated', { userId: actorId, companyId, meta: { ...input } }, client);
  return getAccount(companyId);
}

/** Reads width/height from PNG (IHDR) or JPEG (SOFn marker) headers without an image library. */
export function imageSize(buf: Buffer, mime: 'image/png' | 'image/jpeg'): { width: number; height: number } | null {
  if (mime === 'image/png') {
    if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('ascii', 12, 16) !== 'IHDR') return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1]!;
    const len = buf.readUInt16BE(i + 2);
    // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

export async function uploadLogo(companyId: string, dataUrl: string, actorId: string, client: ClientInfo) {
  const [, mimePart, b64] = /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(dataUrl) ?? [];
  const mime = mimePart as 'image/png' | 'image/jpeg' | undefined;
  if (!mime || !b64) throw new AppError(400, 'VALIDATION_ERROR', 'Upload a PNG or JPEG image.', { logo: 'Upload a PNG or JPEG image.' });
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > LOGO_MAX_BYTES) throw new AppError(400, 'VALIDATION_ERROR', 'The logo must be 250 KB or smaller.', { logo: 'The logo must be 250 KB or smaller.' });
  // Check the actual bytes, not just the declared type.
  const size = imageSize(buf, mime);
  if (!size) throw new AppError(400, 'VALIDATION_ERROR', 'This file is not a valid PNG or JPEG image.', { logo: 'This file is not a valid PNG or JPEG image.' });
  if (size.width > LOGO_MAX_PX || size.height > LOGO_MAX_PX)
    throw new AppError(400, 'VALIDATION_ERROR', `The logo is ${size.width}×${size.height}. Use ${LOGO_MAX_PX}×${LOGO_MAX_PX} pixels or smaller.`, { logo: `Use ${LOGO_MAX_PX}×${LOGO_MAX_PX} pixels or smaller.` });
  await prisma.company.update({ where: { id: companyId }, data: { logo: buf, logoMime: mime, logoUpdatedAt: new Date() } });
  await audit('settings.logo_updated', { userId: actorId, companyId, meta: { bytes: buf.length, ...size } }, client);
  return getAccount(companyId);
}

export async function deleteLogo(companyId: string, actorId: string, client: ClientInfo) {
  await prisma.company.update({ where: { id: companyId }, data: { logo: null, logoMime: null, logoUpdatedAt: null } });
  await audit('settings.logo_removed', { userId: actorId, companyId }, client);
  return getAccount(companyId);
}

export async function getLogo(companyId: string) {
  const c = await prisma.company.findUnique({ where: { id: companyId }, select: { logo: true, logoMime: true } });
  if (!c?.logo || !c.logoMime) throw notFound('No logo uploaded.');
  return { bytes: c.logo, mime: c.logoMime };
}

export async function updateModules(companyId: string, enabledModules: ModuleKey[], actorId: string, client: ClientInfo) {
  const unique = [...new Set(enabledModules)];
  await prisma.company.update({ where: { id: companyId }, data: { enabledModules: unique } });
  await audit('settings.modules_updated', { userId: actorId, companyId, meta: { enabledModules: unique } }, client);
  return unique;
}
