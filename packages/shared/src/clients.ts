import { z } from 'zod';
import { countryCodeSchema, listQuerySchema, type Option } from './organization.js';
import { templateValuesSchema, type TemplateField, type TemplateValues } from './clientTemplates.js';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Who in the field can see a client (the panel's all-scope users always can). */
export const CLIENT_VISIBILITIES = ['everyone', 'teams', 'employees'] as const;
export type ClientVisibility = (typeof CLIENT_VISIBILITIES)[number];
export const CLIENT_VISIBILITY_LABELS: Record<ClientVisibility, string> = { everyone: 'Everyone', teams: 'Selected teams', employees: 'Selected employees' };

export const GEOFENCE_PURPOSES = ['notification', 'restriction', 'territory'] as const;
export type GeofencePurpose = (typeof GEOFENCE_PURPOSES)[number];
export const GEOFENCE_PURPOSE_LABELS: Record<GeofencePurpose, string> = { notification: 'In-Out Notification', restriction: 'Work Restriction', territory: 'Territory' };
/** What the area is for. Alerts and punch restrictions based on it are not built yet (they need Notifications and attendance rules). */
export const GEOFENCE_PURPOSE_HINTS: Record<GeofencePurpose, string> = {
  notification: 'An area to watch for arrivals and departures.',
  restriction: 'An area where field work is allowed.',
  territory: 'A sales or service territory.',
};

export const RADIUS_MIN = 10;
export const RADIUS_MAX = 5000;
export const DEFAULT_CLIENT_RADIUS = 100;
export const DEFAULT_GEOFENCE_RADIUS = 300;
export const MAX_BULK_PLACES = 200;
/** Points returned for a map view; filter further to see the rest. */
export const MAP_POINT_LIMIT = 2000;

/* ------------------------------------------------------------------ */
/* Field helpers                                                       */
/* ------------------------------------------------------------------ */

const required = (label: string, min: number, max: number) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .min(min, `${label} must be at least ${min} characters`)
    .max(max, `${label} must be ${max} characters or fewer`);
const optional = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer`)
    .nullish()
    .transform((v) => v || null);
/** Used as list filters, which are sent comma-separated. */
const filterable = (label: string, max: number) => optional(label, max).refine((v) => !v?.includes(','), `${label} can't contain commas`);
const code = (label: string) =>
  z
    .string()
    .trim()
    .max(45, `${label} must be 45 characters or fewer`)
    .regex(/^[\w./-]*$/, 'Use letters, numbers, - _ . /')
    .nullish()
    .transform((v) => v || null);
const email = z
  .string()
  .trim()
  .max(60, 'Email must be 60 characters or fewer')
  .nullish()
  .transform((v) => v || null)
  .pipe(z.email('Enter a valid email address').nullable());
const phone = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v.replace(/[\s-]/g, '') : null))
  .pipe(z.string().regex(/^\d{6,15}$/, 'Enter 6–15 digits').nullable());
const pincode = z
  .string()
  .trim()
  .nullish()
  .transform((v) => v || null)
  .pipe(z.string().regex(/^[A-Za-z0-9 -]{3,10}$/, 'Enter 3–10 letters or digits').nullable());
const lat = z.number({ error: 'Enter a latitude' }).min(-90, 'Latitude is between -90 and 90').max(90, 'Latitude is between -90 and 90');
const lng = z.number({ error: 'Enter a longitude' }).min(-180, 'Longitude is between -180 and 180').max(180, 'Longitude is between -180 and 180');
const radius = (fallback: number) => z.number({ error: 'Enter a radius' }).int('Use whole metres').min(RADIUS_MIN, `At least ${RADIUS_MIN} m`).max(RADIUS_MAX, `At most ${RADIUS_MAX} m`).default(fallback);
const uuidList = (max: number) => z.array(z.uuid()).max(max).default([]);

/** Contact number needs its country code, and the other way round. */
const contactOk = (c: { countryCode?: string | null; contactNumber?: string | null }, ctx: z.RefinementCtx) => {
  if (c.contactNumber && !c.countryCode) ctx.addIssue({ code: 'custom', path: ['countryCode'], message: 'Choose a country code' });
};
/** Latitude and longitude come as a pair. */
const pairOk = (c: { lat?: number | null; lng?: number | null }, ctx: z.RefinementCtx) => {
  if ((c.lat === null || c.lat === undefined) !== (c.lng === null || c.lng === undefined))
    ctx.addIssue({ code: 'custom', path: [c.lat === null || c.lat === undefined ? 'lat' : 'lng'], message: 'Enter both latitude and longitude, or neither' });
};

/* ------------------------------------------------------------------ */
/* Clients                                                             */
/* ------------------------------------------------------------------ */

export const clientInputSchema = z
  .object({
    name: required('Name', 2, 100),
    code: code('Client ID'),
    visibility: z.enum(CLIENT_VISIBILITIES).default('everyone'),
    visibleTeamIds: uuidList(100),
    visibleEmployeeIds: uuidList(500),
    contactName: required('Contact name', 2, 60),
    countryCode: countryCodeSchema.nullish().transform((v) => v || null),
    contactNumber: phone,
    email,
    address: optional('Address', 255),
    city: filterable('City', 60),
    state: optional('State', 60),
    country: optional('Country', 60),
    pincode,
    lat: lat.nullish().transform((v) => v ?? null),
    lng: lng.nullish().transform((v) => v ?? null),
    radius: radius(DEFAULT_CLIENT_RADIUS),
    canOverrideAddress: z.boolean().default(false),
    category: filterable('Category', 50),
    description: optional('Description', 500),
    /**
     * Settings → Client Templates: extra fields; values are checked against the template on the server.
     * Leaving templateId out keeps the client's current template and values; null removes the template.
     */
    templateId: z.uuid('Choose a template from the list').nullish(),
    templateValues: templateValuesSchema,
  })
  .superRefine((c, ctx) => {
    contactOk(c, ctx);
    pairOk(c, ctx);
    if (c.visibility === 'teams' && !c.visibleTeamIds.length) ctx.addIssue({ code: 'custom', path: ['visibleTeamIds'], message: 'Choose at least one team' });
    if (c.visibility === 'employees' && !c.visibleEmployeeIds.length) ctx.addIssue({ code: 'custom', path: ['visibleEmployeeIds'], message: 'Choose at least one employee' });
  });
export type ClientInput = z.input<typeof clientInputSchema>;
export type ClientInputParsed = z.output<typeof clientInputSchema>;

const csvList = (max: number) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean)))
    .pipe(z.array(z.string().max(60)).max(max));
const uuidQuery = csvList(200).pipe(z.array(z.uuid()));

export const CLIENT_SORTS = ['name', 'code', 'city', 'category', 'createdAt', 'updatedAt'] as const;
export const clientQuerySchema = listQuerySchema.extend({
  category: csvList(50),
  city: csvList(50),
  /** Clients visible to any of these teams (everyone-visible clients included). */
  teamId: uuidQuery,
  /** has = with a map position, none = without. */
  location: z.enum(['all', 'has', 'none']).default('all'),
});
export type ClientQuery = z.output<typeof clientQuerySchema>;

export interface ClientDTO {
  id: string;
  name: string;
  code: string | null;
  visibility: ClientVisibility;
  visibleTeams: Option[];
  visibleEmployees: Option[];
  contactName: string | null;
  countryCode: string | null;
  contactNumber: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  pincode: string | null;
  lat: number | null;
  lng: number | null;
  radius: number;
  canOverrideAddress: boolean;
  category: string | null;
  description: string | null;
  template: Option | null;
  templateValues: TemplateValues;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
  /** The caller may change it (edit permission, and it is theirs to manage). */
  editable: boolean;
}

export interface ClientOptionsDTO {
  categories: string[];
  cities: string[];
  /** Teams and employees the caller may make a client visible to. */
  teams: Option[];
  employees: (Option & { code: string })[];
  /** Client templates the caller may use, with their fields. */
  templates: (Option & { fields: TemplateField[] })[];
}

/* ------------------------------------------------------------------ */
/* Sites                                                               */
/* ------------------------------------------------------------------ */

export const siteInputSchema = z
  .object({
    name: required('Site name', 2, 100),
    code: code('Site ID'),
    siteTypeId: z.uuid('Choose a site type').nullish().transform((v) => v ?? null),
    address: optional('Address', 255),
    city: optional('City', 60),
    pincode,
    lat,
    lng,
    radius: radius(DEFAULT_CLIENT_RADIUS),
    email,
    description: optional('Description', 500),
    contactName: optional('Contact person', 60),
    countryCode: countryCodeSchema.nullish().transform((v) => v || null),
    contactNumber: phone,
  })
  .superRefine(contactOk);
export type SiteInput = z.input<typeof siteInputSchema>;
export type SiteInputParsed = z.output<typeof siteInputSchema>;

export const SITE_SORTS = ['name', 'code', 'siteType', 'createdAt', 'updatedAt'] as const;
export const siteQuerySchema = listQuerySchema.extend({ siteTypeId: uuidQuery });
export type SiteQuery = z.output<typeof siteQuerySchema>;

export interface SiteDTO {
  id: string;
  name: string;
  code: string | null;
  siteType: Option | null;
  address: string | null;
  city: string | null;
  pincode: string | null;
  lat: number;
  lng: number;
  radius: number;
  email: string | null;
  description: string | null;
  contactName: string | null;
  countryCode: string | null;
  contactNumber: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
}

export interface SiteOptionsDTO {
  siteTypes: Option[];
}

/* ------------------------------------------------------------------ */
/* Geofences                                                           */
/* ------------------------------------------------------------------ */

export const geofenceInputSchema = z.object({
  name: required('Geofence name', 2, 100),
  purpose: z.enum(GEOFENCE_PURPOSES, { error: 'Choose a purpose' }),
  address: optional('Address', 255),
  lat,
  lng,
  radius: radius(DEFAULT_GEOFENCE_RADIUS),
  description: optional('Description', 500),
});
export type GeofenceInput = z.input<typeof geofenceInputSchema>;
export type GeofenceInputParsed = z.output<typeof geofenceInputSchema>;

export const GEOFENCE_SORTS = ['name', 'purpose', 'radius', 'createdAt', 'updatedAt'] as const;
export const geofenceQuerySchema = listQuerySchema.extend({ purpose: z.enum([...GEOFENCE_PURPOSES, 'all']).default('all') });
export type GeofenceQuery = z.output<typeof geofenceQuerySchema>;

export interface GeofenceDTO {
  id: string;
  name: string;
  purpose: GeofencePurpose;
  address: string | null;
  lat: number;
  lng: number;
  radius: number;
  description: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Bulk actions and maps                                               */
/* ------------------------------------------------------------------ */

const ids = z.array(z.uuid()).min(1, 'Select at least one').max(MAX_BULK_PLACES, `At most ${MAX_BULK_PLACES} at a time`);
export const placeIdsSchema = z.object({ ids });
export type PlaceIdsInput = z.infer<typeof placeIdsSchema>;

/** Clients → sites. Clients without a map position can't become sites and are skipped. */
export const clientMoveSchema = z.object({ ids, siteTypeId: z.uuid().nullish().transform((v) => v ?? null) });
export type ClientMoveInput = z.input<typeof clientMoveSchema>;
/** Sites → geofences. */
export const siteConvertSchema = z.object({ ids, purpose: z.enum(GEOFENCE_PURPOSES, { error: 'Choose a purpose' }) });
export type SiteConvertInput = z.input<typeof siteConvertSchema>;
/** Geofences → sites. */
export const geofenceConvertSchema = z.object({ ids, siteTypeId: z.uuid().nullish().transform((v) => v ?? null) });
export type GeofenceConvertInput = z.input<typeof geofenceConvertSchema>;

export interface PlaceBulkResult {
  /** Records deleted, moved or converted. */
  done: number;
  /** Skipped records with the reason, e.g. a client without a map position. */
  skipped: { name: string; reason: string }[];
}

export interface MapPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radius: number;
  /** Category, site type or purpose label. */
  kind: string | null;
  address: string | null;
}
export interface MapPointsDTO {
  points: MapPoint[];
  /** Matching records with a position; more than points.length when the limit was reached. */
  total: number;
  /** Matching records without a position (clients only). */
  withoutLocation: number;
}
