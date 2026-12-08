import { z } from 'zod';

/**
 * Shared file storage. Files are uploaded as data URLs to POST /files with a purpose, come back as a
 * draft id, and are attached when the record that uses them is saved. They are downloaded only through
 * GET /files/:id, which checks that the caller may see the record the file belongs to.
 */
export const FILE_PURPOSES = ['leave_attachment', 'product_image', 'task_photo', 'task_file'] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];
export const FILE_TYPES = ['image/png', 'image/jpeg', 'application/pdf'] as const;
export type FileType = (typeof FILE_TYPES)[number];

export const FILE_RULES: Record<FilePurpose, { types: readonly FileType[]; maxBytes: number; label: string }> = {
  leave_attachment: { types: ['image/png', 'image/jpeg', 'application/pdf'], maxBytes: 2 * 1024 * 1024, label: 'PNG, JPEG or PDF, up to 2 MB' },
  product_image: { types: ['image/png', 'image/jpeg'], maxBytes: 1024 * 1024, label: 'PNG or JPEG, up to 1 MB' },
  task_photo: { types: ['image/png', 'image/jpeg'], maxBytes: 2 * 1024 * 1024, label: 'PNG or JPEG, up to 2 MB' },
  task_file: { types: ['image/png', 'image/jpeg', 'application/pdf'], maxBytes: 2 * 1024 * 1024, label: 'PNG, JPEG or PDF, up to 2 MB' },
};

/** Base64 grows data by a third; the JSON limit for one upload. */
export const FILE_UPLOAD_MAX_CHARS = Math.ceil((2 * 1024 * 1024 * 4) / 3) + 200;

export const fileUploadSchema = z.object({
  purpose: z.enum(FILE_PURPOSES, 'Unknown file purpose'),
  name: z.string().trim().min(1, 'File name is required').max(120, 'File name must be 120 characters or fewer'),
  dataUrl: z.string().max(FILE_UPLOAD_MAX_CHARS, 'The file is too large'),
});
export type FileUploadInput = z.infer<typeof fileUploadSchema>;

export interface StoredFileDTO {
  id: string;
  name: string;
  mime: FileType;
  size: number;
  /** Authenticated download URL (never public). */
  url: string;
}

/** Up to this many files per leave request or task file field. */
export const MAX_FILES_PER_ITEM = 3;
export const fileIdsSchema = z.array(z.uuid('Invalid file')).max(MAX_FILES_PER_ITEM, `Attach at most ${MAX_FILES_PER_ITEM} files`).default([]);

export const fileUrl = (id: string) => `/api/v1/files/${id}`;
