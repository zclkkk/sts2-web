import { expect, it } from 'vitest';
import * as G from '../src/index';

// Observed from the Linux v0.114.0 sts2.dll, using RunRngSet(seed).UpFront.NextInt(10000).
it.each([
  ['A', [6840, 3924, 7793, 1167, 4609, 8922]],
  ['B', [1272, 5466, 3068, 943, 2853, 6491]],
  ['CONTINUE1', [2466, 9546, 7529, 6013, 4821, 3719]],
  ['种子🌱0123456789abcdefghijABCDEFGHIJKL', [975, 341, 1243, 7908, 224, 5472]],
] as const)('reproduces the original opening rolls for %s across a save and reload', (seed, expected) => {
  const run = new G.RunRngSet().$ctor_RunRngSet$String(seed);
  const draw = (rng: G.Rng) => Array.from({ length: 3 }, () => rng.NextInt$1(10000));
  expect(draw(run.UpFront)).toEqual(expected.slice(0, 3));
  const saved = JSON.stringify(G.$.snapshot(run.ToSerializable()));
  const resumed = G.RunRngSet.FromSave(G.$.restore(JSON.parse(saved)));
  expect(draw(resumed.UpFront)).toEqual(expected.slice(3));
  expect(draw(run.UpFront)).toEqual(expected.slice(3));
});

it('fills a partial final word in the same order as the original game', () => {
  const rng = new G.MegaRandom().$ctor_MegaRandom$UInt64(G.StringHelper.GetDeterministicHashCode('A'));
  const bytes = new Uint8Array(11);
  rng.NextBytes(bytes);
  expect(Array.from(bytes)).toEqual([0x4f, 0x0e, 0x22, 0x4c, 0x42, 0xc5, 0x5e, 0x5c, 0xb0, 0x25, 0x7f]);
});

it('resumes the original rolls from a serialized combat checkpoint', () => {
  const rng = new G.RunRngSet().$ctor_RunRngSet$String('A').UpFront;
  expect(rng.NextInt$1(10000)).toBe(6840);
  const writer = G.PacketWriter.$new();
  rng.ToSerializable().Serialize(writer);
  const reader = G.PacketReader.$new();
  reader.Reset(writer.Buffer);
  const saved = G.SerializableRng.$new();
  saved.Deserialize(reader);
  const resumed = new G.Rng().$ctor_Rng$SerializableRng(saved);
  expect(Array.from({ length: 3 }, () => resumed.NextInt$1(10000))).toEqual([3924, 7793, 1167]);
});
