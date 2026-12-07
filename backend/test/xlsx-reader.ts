import { inflateRawSync } from 'node:zlib';

/** Test-only reader for the XLSX files the API writes: unzips the package and reads sheet 1's cells. */

export function unzip(buf: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(dataStart, dataStart + size);
    files.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

export interface Cell {
  value: string | number;
  style: number;
}

const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** Rows of sheet 1 as cells keyed by column letter; text cells are strings, numeric cells numbers. */
export function readSheet(buf: Buffer): Record<string, Cell>[] {
  const files = unzip(buf);
  for (const required of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml'])
    if (!files.has(required)) throw new Error(`missing ${required}`);
  const xml = files.get('xl/worksheets/sheet1.xml')!.toString('utf8');
  const rows: Record<string, Cell>[] = [];
  for (const m of xml.matchAll(/<row r="(\d+)">(.*?)<\/row>/g)) {
    const row: Record<string, Cell> = {};
    for (const c of m[2]!.matchAll(/<c r="([A-Z]+)\d+"([^>]*)>(.*?)<\/c>/g)) {
      const attrs = c[2]!;
      const style = Number(/ s="(\d+)"/.exec(attrs)?.[1] ?? 0);
      const text = /<t[^>]*>(.*?)<\/t>/.exec(c[3]!);
      row[c[1]!] = text ? { value: unescape(text[1]!), style } : { value: Number(/<v>(.*?)<\/v>/.exec(c[3]!)![1]), style };
    }
    rows[Number(m[1]) - 1] = row;
  }
  return rows;
}

/** Plain values of each row, in column order. */
export const sheetValues = (buf: Buffer) => readSheet(buf).map((r) => Object.keys(r).sort((a, b) => a.length - b.length || a.localeCompare(b)).map((k) => r[k]!.value));

/** Excel serial day → YYYY-MM-DD (and HH:MM when there is a time part). */
export function fromSerial(n: number) {
  const ms = Math.round(n * 86_400_000) + Date.UTC(1899, 11, 30);
  const iso = new Date(ms).toISOString();
  return n % 1 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}
