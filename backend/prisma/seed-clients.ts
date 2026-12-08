/**
 * Clients & Sites development data. Entirely synthetic: invented business names, "Demo" street
 * addresses, placeholder phone numbers (90000 0xxxx) and positions scattered around the seeded
 * punch area. Nothing comes from a real customer list.
 *
 * Re-runnable: records the seed owns are replaced on every run:
 * - clients and sites with an ID starting "DEMO-"
 * - geofences whose description is DEMO_NOTE
 *
 * Mix: most clients are visible to everyone, some only to one team, a few only to the Marketing
 * Person login; a handful have no map position (so "Move to site" has something to skip).
 */
import type { PrismaClient } from '../src/generated/prisma/client.js';

const MARK = 'DEMO-';
const DEMO_NOTE = 'Demo area created by the development seed.';
const CENTER = { lat: 18.53, lng: 73.86 };

function rand(...parts: (string | number)[]) {
  let h = 2166136261;
  for (const c of parts.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}
const pick = <T>(list: readonly T[], r: number) => list[Math.floor(r * list.length) % list.length]!;
const around = (key: string, spread: number) => ({
  lat: +(CENTER.lat + (rand(key, 'lat') - 0.5) * spread).toFixed(6),
  lng: +(CENTER.lng + (rand(key, 'lng') - 0.5) * spread).toFixed(6),
});

const FIRST = ['Sunrise', 'Lotus', 'Evergreen', 'Silverline', 'Bluebell', 'Harmony', 'Pinnacle', 'Riverside', 'Golden Leaf', 'Maple', 'Northstar', 'Orchid', 'Cedar', 'Horizon', 'Crescent', 'Summit'];
const SECOND = ['Traders', 'Mart', 'Stores', 'Medicals', 'Distributors', 'Supplies', 'Enterprises', 'Retail', 'Wholesale', 'Agencies'];
const CATEGORIES = ['Retailer', 'Distributor', 'Wholesaler', 'Pharmacy', 'Supermarket'];
const AREAS = ['Market Road', 'Station Road', 'Ring Road', 'Hill View', 'Lake Side', 'Park Lane', 'Mill Street', 'Temple Road'];
const CITIES = ['Pune', 'Pune', 'Pune', 'Pimpri-Chinchwad', 'Hadapsar', 'Wakad'];
const CONTACTS = ['A. Rao', 'B. Menon', 'C. Kulkarni', 'D. Shah', 'E. Pillai', 'F. Joshi', 'G. Das', 'H. Verma', 'I. Bhatt', 'J. Sethi'];

export async function seedClients(prisma: PrismaClient, companyId: string, createdById: string) {
  await prisma.client.deleteMany({ where: { companyId, code: { startsWith: MARK } } });
  await prisma.site.deleteMany({ where: { companyId, code: { startsWith: MARK } } });
  await prisma.geofence.deleteMany({ where: { companyId, description: DEMO_NOTE } });

  const teams = new Map((await prisma.team.findMany({ where: { companyId }, select: { id: true, name: true } })).map((t) => [t.name, t.id]));
  // Employee #0 is the Marketing Person login (see seed.ts).
  const mp = await prisma.employee.findFirst({ where: { companyId, internalId: 'EMP1001' }, select: { id: true } });

  const clients = Array.from({ length: 72 }, (_, i) => {
    const key = `client-${i}`;
    const name = `${pick(FIRST, rand(key, 'f'))} ${pick(SECOND, rand(key, 's'))} ${i + 1}`;
    const city = pick(CITIES, rand(key, 'city'));
    const located = i % 12 !== 11; // every twelfth client has no map position yet
    const pos = around(key, 0.22);
    const vis = i % 9 === 4 ? 'teams' : i % 15 === 7 && mp ? 'employees' : 'everyone';
    const team = pick(['North Zone', 'South Zone', 'East Zone', 'West Zone', 'Central'], rand(key, 't'));
    return {
      companyId,
      name,
      code: `${MARK}CL-${String(i + 1).padStart(3, '0')}`,
      visibility: vis,
      visibleTeamIds: vis === 'teams' && teams.get(team) ? [teams.get(team)!] : [],
      visibleEmployeeIds: vis === 'employees' && mp ? [mp.id] : [],
      contactName: pick(CONTACTS, rand(key, 'c')),
      countryCode: '+91',
      contactNumber: `900000${String(1000 + i).slice(-4)}`,
      email: i % 3 === 0 ? `contact${i + 1}@example.com` : null,
      address: `${10 + Math.floor(rand(key, 'no') * 180)}, Demo ${pick(AREAS, rand(key, 'a'))}`,
      city,
      state: 'Maharashtra',
      country: 'India',
      pincode: `4110${String(10 + Math.floor(rand(key, 'pin') * 60)).padStart(2, '0')}`,
      lat: located ? pos.lat : null,
      lng: located ? pos.lng : null,
      radius: pick([50, 100, 100, 150, 200], rand(key, 'r')),
      canOverrideAddress: i % 5 === 0,
      category: pick(CATEGORIES, rand(key, 'cat')),
      description: i % 4 === 0 ? 'Visit fortnightly; prefers morning visits.' : null,
      createdById,
      updatedById: createdById,
    };
  });
  await prisma.client.createMany({ data: clients });

  const types = new Map((await prisma.siteType.findMany({ where: { companyId }, select: { id: true, name: true } })).map((t) => [t.name, t.id]));
  const SITES: [string, string][] = [
    ['Central Warehouse', 'Warehouse'],
    ['East Warehouse', 'Warehouse'],
    ['Demo Retail Store A', 'Retail Store'],
    ['Demo Retail Store B', 'Retail Store'],
    ['Demo Retail Store C', 'Retail Store'],
    ['North Distributor Hub', 'Distributor'],
    ['South Distributor Hub', 'Distributor'],
    ['Regional Office', 'Office'],
  ];
  await prisma.site.createMany({
    data: SITES.map(([name, type], i) => ({
      companyId,
      name,
      code: `${MARK}ST-${String(i + 1).padStart(2, '0')}`,
      siteTypeId: types.get(type) ?? null,
      address: `${20 + i * 7}, Demo Industrial Area`,
      city: 'Pune',
      pincode: `4110${String(20 + i).padStart(2, '0')}`,
      ...around(`site-${i}`, 0.18),
      radius: type === 'Warehouse' ? 250 : 100,
      email: i % 2 === 0 ? `site${i + 1}@example.com` : null,
      description: null,
      contactName: pick(CONTACTS, rand('site', i)),
      countryCode: '+91',
      contactNumber: `900001${String(1000 + i).slice(-4)}`,
      createdById,
      updatedById: createdById,
    })),
  });

  const FENCES: [string, string, number][] = [
    ['City Centre Zone', 'territory', 2500],
    ['North Territory', 'territory', 3000],
    ['Warehouse Perimeter', 'notification', 400],
    ['Head Office Campus', 'restriction', 300],
    ['Market Area', 'notification', 600],
    ['Industrial Belt', 'territory', 2000],
  ];
  await prisma.geofence.createMany({
    data: FENCES.map(([name, purpose, radius], i) => ({ companyId, name, purpose, address: `Demo locality ${i + 1}`, ...around(`fence-${i}`, 0.16), radius, description: DEMO_NOTE, createdById, updatedById: createdById })),
  });

  return { clients: clients.length, sites: SITES.length, geofences: FENCES.length };
}
