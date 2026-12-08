import { z } from 'zod';

/**
 * Settings → Announcements: a message shown as a modal to every signed-in user of the company while
 * it is active and inside its window. "Don't show again" hides it for that user; closing hides it
 * for the rest of the browser session only.
 */
export const announcementInputSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(100, 'At most 100 characters'),
    body: z.string().trim().min(1, 'Message is required').max(2000, 'At most 2000 characters'),
    startsAt: z.iso.datetime({ offset: true, error: 'Choose a start date and time' }),
    endsAt: z.iso.datetime({ offset: true, error: 'Choose an end date and time' }).nullish().transform((v) => v ?? null),
    active: z.boolean().default(true),
  })
  .refine((a) => !a.endsAt || Date.parse(a.endsAt) > Date.parse(a.startsAt), { path: ['endsAt'], message: 'End must be after the start' });
export type AnnouncementInput = z.input<typeof announcementInputSchema>;
export type AnnouncementInputParsed = z.output<typeof announcementInputSchema>;

export type AnnouncementState = 'scheduled' | 'live' | 'ended' | 'off';

export interface AnnouncementDTO {
  id: string;
  title: string;
  body: string;
  startsAt: string;
  endsAt: string | null;
  active: boolean;
  state: AnnouncementState;
  /** Users who chose "Don't show again". */
  dismissedCount: number;
  createdBy: string | null;
  createdAt: string;
}

/** What the signed-in user sees. */
export interface LiveAnnouncementDTO {
  id: string;
  title: string;
  body: string;
  startsAt: string;
}
