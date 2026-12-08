import type { CustomField } from '../../generated/prisma/client.js';
import type { CustomFieldDTO, CustomFieldInput, CustomFieldType, CustomFieldValues } from '@fieldops/shared';
import { prisma } from '../../db.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';

const ENTITY = 'employee';

export const toCustomFieldDTO = (f: CustomField): CustomFieldDTO => ({
  id: f.id,
  name: f.name,
  type: f.type as CustomFieldType,
  options: f.options,
  active: f.active,
  required: f.required,
  sequence: f.sequence,
});

export async function listCustomFields(companyId: string, onlyActive = false): Promise<CustomFieldDTO[]> {
  const rows = await prisma.customField.findMany({ where: { companyId, entity: ENTITY, ...(onlyActive ? { active: true } : {}) }, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }] });
  return rows.map(toCustomFieldDTO);
}

async function assertNameFree(companyId: string, name: string, exceptId?: string) {
  const clash = await prisma.customField.findFirst({ where: { companyId, entity: ENTITY, name: { equals: name, mode: 'insensitive' }, NOT: exceptId ? { id: exceptId } : undefined } });
  if (clash) throw new AppError(409, 'CONFLICT', 'A field with this name already exists.', { name: 'A field with this name already exists.' });
}

type Parsed = Required<Pick<CustomFieldInput, 'name' | 'type'>> & { options: string[]; active: boolean; required: boolean };

export async function createCustomField(companyId: string, input: Parsed) {
  await assertNameFree(companyId, input.name);
  const last = await prisma.customField.aggregate({ where: { companyId, entity: ENTITY }, _max: { sequence: true } });
  const row = await prisma.customField.create({
    data: { companyId, entity: ENTITY, name: input.name, type: input.type, options: input.type === 'dropdown' ? input.options : [], active: input.active, required: input.required, sequence: (last._max.sequence ?? 0) + 1 },
  });
  return toCustomFieldDTO(row);
}

export async function updateCustomField(companyId: string, id: string, input: Parsed) {
  const row = await prisma.customField.findFirst({ where: { id, companyId, entity: ENTITY } });
  if (!row) throw notFound('Field not found.');
  // Changing the type would silently invalidate values already saved on employees.
  if (row.type !== input.type) throw new AppError(409, 'TYPE_LOCKED', 'The input type of an existing field cannot be changed. Create a new field instead.', { type: 'The input type cannot be changed after creation.' });
  await assertNameFree(companyId, input.name, id);
  const updated = await prisma.customField.update({
    where: { id },
    data: { name: input.name, options: input.type === 'dropdown' ? input.options : [], active: input.active, required: input.required },
  });
  return toCustomFieldDTO(updated);
}

export async function deleteCustomField(companyId: string, id: string) {
  const row = await prisma.customField.findFirst({ where: { id, companyId, entity: ENTITY } });
  if (!row) throw notFound('Field not found.');
  // Stored values under this id are ignored from now on (they are not shown or validated).
  await prisma.customField.delete({ where: { id } });
}

export async function reorderCustomFields(companyId: string, ids: string[]) {
  const rows = await prisma.customField.findMany({ where: { companyId, entity: ENTITY }, select: { id: true } });
  const all = new Set(rows.map((r) => r.id));
  if (ids.length !== all.size || ids.some((id) => !all.has(id))) throw conflict('The field list changed. Reload and try again.');
  await prisma.$transaction(ids.map((id, i) => prisma.customField.update({ where: { id }, data: { sequence: i + 1 } })));
  return listCustomFields(companyId);
}

/**
 * Validates submitted employee custom-field values against the company's definitions.
 * - Active fields: type-checked; required ones must have a value.
 * - Inactive fields: previously saved values are kept untouched (hidden, not lost).
 * - Unknown ids are dropped.
 */
export async function validateCustomFieldValues(companyId: string, submitted: CustomFieldValues, previous: CustomFieldValues = {}): Promise<CustomFieldValues> {
  const defs = await prisma.customField.findMany({ where: { companyId, entity: ENTITY } });
  const out: CustomFieldValues = {};
  const errors: Record<string, string> = {};
  for (const f of defs) {
    if (!f.active) {
      if (previous[f.id] !== undefined) out[f.id] = previous[f.id]!;
      continue;
    }
    const raw = submitted[f.id];
    const empty = raw === undefined || raw === null || raw === '';
    if (empty) {
      if (f.required && f.type !== 'checkbox') errors[`customFields.${f.id}`] = `${f.name} is required`;
      out[f.id] = f.type === 'checkbox' ? false : null;
      continue;
    }
    switch (f.type) {
      case 'text':
        if (typeof raw !== 'string') errors[`customFields.${f.id}`] = `${f.name} must be text`;
        else out[f.id] = raw.trim().slice(0, 500);
        break;
      case 'number': {
        const n = typeof raw === 'number' ? raw : Number(raw);
        if (!Number.isFinite(n)) errors[`customFields.${f.id}`] = `${f.name} must be a number`;
        else out[f.id] = n;
        break;
      }
      case 'date':
        if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) errors[`customFields.${f.id}`] = `${f.name} must be a date`;
        else out[f.id] = raw;
        break;
      case 'dropdown':
        if (typeof raw !== 'string' || !f.options.includes(raw)) errors[`customFields.${f.id}`] = `Choose one of the ${f.name} options`;
        else out[f.id] = raw;
        break;
      case 'checkbox':
        out[f.id] = raw === true;
        if (f.required && raw !== true) errors[`customFields.${f.id}`] = `${f.name} must be ticked`;
        break;
    }
  }
  if (Object.keys(errors).length) throw new AppError(400, 'VALIDATION_ERROR', 'Some custom fields are invalid.', errors);
  return out;
}
