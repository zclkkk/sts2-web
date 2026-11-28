// System.IO.Hashing.XxHash64.HashToUInt64, over the supplied UTF-8 byte span.
import { compact64, rotateLeft64 } from './int64';

const P1 = 11400714785074694791n, P2 = 14029467366897019727n, P3 = 1609587929392839161n;
const P4 = 9650029242287828579n, P5 = 2870177450012600261n;
const u64 = (v: bigint) => BigInt.asUintN(64, v);
const round = (acc: bigint, lane: bigint) => u64(rotateLeft64(acc + lane * P2, 31) * P1);

export function hashToUInt64(bytes: ArrayLike<number>, seed: bigint | number = 0) {
  let pos = 0;
  const read = (width: number) => {
    let word = 0n;
    for (let i = 0; i < width; i++) word |= BigInt(bytes[pos++]) << BigInt(i * 8);
    return word;
  };
  const s = BigInt(seed);
  let hash = s + P5;
  if (bytes.length >= 32) {
    const lanes = [s + P1 + P2, s + P2, s, s - P1];
    while (pos <= bytes.length - 32) {
      for (let i = 0; i < lanes.length; i++) lanes[i] = round(lanes[i], read(8));
    }
    hash = u64(rotateLeft64(lanes[0], 1) + rotateLeft64(lanes[1], 7) + rotateLeft64(lanes[2], 12) + rotateLeft64(lanes[3], 18));
    for (const lane of lanes) hash = u64((hash ^ round(0n, lane)) * P1 + P4);
  }
  hash = u64(hash + BigInt(bytes.length));
  while (pos <= bytes.length - 8) hash = u64(rotateLeft64(hash ^ round(0n, read(8)), 27) * P1 + P4);
  if (pos <= bytes.length - 4) hash = u64(rotateLeft64(hash ^ (read(4) * P1), 23) * P2 + P3);
  while (pos < bytes.length) hash = u64(rotateLeft64(hash ^ (read(1) * P5), 11) * P1);
  hash = u64((hash ^ (hash >> 33n)) * P2);
  hash = u64((hash ^ (hash >> 29n)) * P3);
  return compact64(hash ^ (hash >> 32n));
}
