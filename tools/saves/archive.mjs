// Read just the two known ZIP members. No extraction, path expansion, or game process access.
import { open } from 'node:fs/promises';
import { crc32, inflateRawSync } from 'node:zlib';

const MiB = 1024 ** 2;
const dataLimit = 512 * MiB;
const metadataLimit = 4 * MiB;
export function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function readAt(file, offset, length, size) {
  check(offset >= 0 && length >= 0 && offset + length <= size, 'ZIP entry outside save');
  const out = Buffer.allocUnsafe(length);
  for (let n = 0; n < length;) {
    const { bytesRead } = await file.read(out, n, length - n, offset + n);
    check(bytesRead > 0, 'Truncated save');
    n += bytesRead;
  }
  return out;
}

async function directory(file, size) {
  const tailSize = Math.min(65557, size);
  const tail = await readAt(file, size - tailSize, tailSize, size);
  let end = tail.length - 22;
  while (end >= 0 && (tail.readUInt32LE(end) !== 0x06054b50 ||
    end + 22 + tail.readUInt16LE(end + 20) !== tail.length)) end--;
  check(end >= 0, 'No complete ZIP directory');
  const count = tail.readUInt16LE(end + 10);
  const length = tail.readUInt32LE(end + 12);
  const offset = tail.readUInt32LE(end + 16);
  check(tail.readUInt32LE(end + 4) === 0 && count === tail.readUInt16LE(end + 8) &&
    count <= 10000 && length <= 8 * MiB && offset + length <= size - tailSize + end,
    'Unsupported ZIP64, multi-volume or malformed save');
  const bytes = await readAt(file, offset, length, size);
  const entries = {};
  let i = 0;
  for (let n = 0; n < count; n++) {
    check(i + 46 <= length && bytes.readUInt32LE(i) === 0x02014b50, 'Invalid ZIP entry');
    const nameSize = bytes.readUInt16LE(i + 28);
    const next = i + 46 + nameSize + bytes.readUInt16LE(i + 30) + bytes.readUInt16LE(i + 32);
    check(next <= length, 'Truncated ZIP directory');
    const name = bytes.subarray(i + 46, i + 46 + nameSize);
    const kind = name.toString('utf8').match(/\.(SaveGameData|SaveGameMetadata)$/)?.[1];
    if (kind) {
      check(!entries[kind], 'Duplicate save member');
      entries[kind] = {
        name, method: bytes.readUInt16LE(i + 10), flags: bytes.readUInt16LE(i + 8),
        crc: bytes.readUInt32LE(i + 16), packed: bytes.readUInt32LE(i + 20),
        size: bytes.readUInt32LE(i + 24), start: bytes.readUInt32LE(i + 42),
      };
    }
    i = next;
  }
  check(entries.SaveGameMetadata && entries.SaveGameData, 'Required save entries missing');
  return entries;
}

async function entry(file, size, e, limit) {
  check(e.size > 0 && e.size <= limit && e.packed <= limit, 'Unexpected save member size');
  check((e.flags & 1) === 0 && (e.method === 0 || e.method === 8), 'Unsupported ZIP encoding');
  const header = await readAt(file, e.start, 30, size);
  check(header.readUInt32LE(0) === 0x04034b50 && header.readUInt16LE(8) === e.method &&
    header.readUInt16LE(6) === e.flags, 'Invalid ZIP local header');
  const name = await readAt(file, e.start + 30, header.readUInt16LE(26), size);
  check(name.equals(e.name), 'Mismatched ZIP member name');
  const start = e.start + 30 + name.length + header.readUInt16LE(28);
  const packed = await readAt(file, start, e.packed, size);
  const raw = e.method === 8 ? inflateRawSync(packed, { maxOutputLength: e.size }) : packed;
  check(raw.length === e.size && crc32(raw) === e.crc, 'Save member failed size or CRC check');
  return raw;
}

export const stamp = stat => [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');

export async function readSave(path, expectedStamp, city, metadataOnly = false) {
  const file = await open(path, 'r');
  try {
    const before = await file.stat();
    check(before.isFile() && before.size <= 1024 * MiB, 'Expected a regular save under 1 GiB');
    check(!expectedStamp || stamp(before) === expectedStamp, 'Save changed before read');
    const entries = await directory(file, before.size);
    const raw = await entry(file, before.size, entries.SaveGameMetadata, metadataLimit);
    const { cityName } = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
    check(typeof cityName === 'string' && cityName.trim().length > 0 && cityName.length < 512,
      'Save has no valid city name');
    if (city != null && cityName !== city) return null;
    const data = metadataOnly ? undefined : await entry(file, before.size, entries.SaveGameData, dataLimit);
    check(stamp(await file.stat()) === stamp(before), 'Save changed during read');
    return { cityName, data };
  } finally {
    await file.close();
  }
}
