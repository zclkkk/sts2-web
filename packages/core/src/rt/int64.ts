// Keep small CLR longs usable as ordinary JS indices. Wide arithmetic always runs at CLR width.
export type Int64 = bigint | number;
const signed = BigInt.asIntN;
const unsigned = BigInt.asUintN;
export function compact64(value: bigint): Int64 {
  return value >= Number.MIN_SAFE_INTEGER && value <= Number.MAX_SAFE_INTEGER ? Number(value) : value;
}
export function int64(value: Int64, isUnsigned: boolean): Int64 {
  const integer = typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
  return compact64((isUnsigned ? unsigned : signed)(64, integer));
}
export function op64(op: string, a: Int64, b: Int64, isUnsigned: boolean): Int64 {
  const wrap = isUnsigned ? unsigned : signed;
  const x = wrap(64, BigInt(a)), y = wrap(64, BigInt(b));
  let result: bigint;
  switch (op) {
    case '+': result = x + y; break;
    case '-': result = x - y; break;
    case '*': result = x * y; break;
    case '/': result = x / y; break;
    case '%': result = x % y; break;
    case '&': result = x & y; break;
    case '|': result = x | y; break;
    case '^': result = x ^ y; break;
    case '<<': result = x << (y & 63n); break;
    case '>>': result = x >> (y & 63n); break;
    case '>>>': result = unsigned(64, x) >> (y & 63n); break;
    default: throw new Error(`Unsupported 64-bit operator ${op}`);
  }
  return compact64(wrap(64, result));
}
export function rotateLeft64(value: bigint, bits: number): bigint {
  const x = unsigned(64, value), k = BigInt(bits & 63);
  return unsigned(64, (x << k) | (x >> (64n - k)));
}
