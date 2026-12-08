import { z } from 'zod';
import type { ModuleKey } from './permissions.js';

/**
 * Panel notifications: a per-user inbox filled by events in the other modules.
 * The reference shows the categories Leaves, Attendance, Expense, Geofence and GPS; Orders and Tasks
 * are added for the order and task events (Inferred).
 */
export const NOTIFICATION_CATEGORIES = ['leaves', 'attendance', 'expense', 'geofence', 'gps', 'orders', 'tasks'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  leaves: 'Leaves',
  attendance: 'Attendance',
  expense: 'Expense',
  geofence: 'Geofence',
  gps: 'GPS',
  orders: 'Orders',
  tasks: 'Tasks',
};

/** The module a category belongs to: its notifications show only while the module is on and the user can view it. */
export const NOTIFICATION_CATEGORY_MODULE: Record<NotificationCategory, ModuleKey> = {
  leaves: 'leaves',
  attendance: 'attendance',
  expense: 'expenses',
  geofence: 'dashboard',
  gps: 'dashboard',
  orders: 'orders',
  tasks: 'tasks',
};

/** Notifications older than this are removed. */
export const NOTIFICATION_RETENTION_DAYS = 90;
export const NOTIFICATION_PAGE_SIZE = 20;

export interface NotificationDTO {
  id: string;
  category: NotificationCategory;
  /** Event, e.g. "leave.submitted", "expense.approved". */
  type: string;
  title: string;
  body: string;
  /** In-app path of the related record or list. */
  link: string;
  /** Who caused it, when a person did. */
  actor: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface NotificationCountsDTO {
  total: number;
  byCategory: Record<NotificationCategory, number>;
}

export interface NotificationListDTO {
  data: NotificationDTO[];
  /** Pass as `before` for the next page; null when there are no more. */
  nextCursor: string | null;
  unread: NotificationCountsDTO;
  /** Categories this user can receive (module on and viewable). */
  categories: NotificationCategory[];
}

const bool = z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean());

export const notificationQuerySchema = z.object({
  category: z.enum(NOTIFICATION_CATEGORIES, 'Choose a category from the list').optional(),
  unread: bool.optional().default(false),
  /** Cursor from the previous page. */
  before: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(NOTIFICATION_PAGE_SIZE),
});
export type NotificationQuery = z.output<typeof notificationQuerySchema>;

export const notificationReadAllSchema = z.object({ category: z.enum(NOTIFICATION_CATEGORIES, 'Choose a category from the list').optional() });

export const notificationReadSchema = z.object({ read: z.boolean() });

export interface NotificationPreferencesDTO {
  /** Categories this user doesn't want notifications for. */
  muted: NotificationCategory[];
  categories: NotificationCategory[];
}

export const notificationPreferencesSchema = z.object({
  muted: z
    .array(z.enum(NOTIFICATION_CATEGORIES, 'Choose categories from the list'))
    .max(NOTIFICATION_CATEGORIES.length)
    .refine((v) => new Set(v).size === v.length, 'Each category can be chosen once'),
});
