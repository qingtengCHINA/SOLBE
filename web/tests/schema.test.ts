import { describe, expect, it } from 'vitest';
import { SECTIONS, getPath, pathsOf, sanitize, setPath } from '../src/app/schema';
import { baseRecipe } from '../src/engine/params';

const base = baseRecipe(), controls = Object.values(SECTIONS).flat().flatMap((s) => [...(s.toggle ? [s.toggle] : []), ...s.items.flatMap(pathsOf)]);
describe('panel schema', () => {
  it('points only at fields that exist in the recipe', () => { for (const p of controls) expect(getPath(base, p), p).not.toBeUndefined(); });
  it('accepts every default as a valid value', () => expect(sanitize(base, structuredClone(base))).toEqual(base));
  it('covers the recipe', () => {
    const leaves: string[] = [], walk = (o: object, p: string) => Object.entries(o).forEach(([k, v]) => (v && typeof v === 'object' ? walk(v, `${p}${k}.`) : leaves.push(p + k)));
    walk(base, '');
    // Set elsewhere in the interface, or fixed by design.
    const other = new Set(['version', 'film', 'print', 'bypass', 'grain.seed', 'output.space', 'enlarger.printLongEdgeMM']);
    expect(leaves.filter((l) => !controls.includes(l) && !other.has(l))).toEqual([]);
  });
});
describe('recipe files', () => {
  it('clamps, drops and repairs hostile input', () => {
    const r = sanitize(base, { grain: { particleArea: 1e9, active: 'yes' }, scanner: { model: 'nope' }, camera: { uv: [0.5, Infinity] }, extra: 1, __proto__: { polluted: 1 } });
    expect(r.grain).toEqual({ ...base.grain, particleArea: 2 });
    expect(r.scanner.model).toBe('hs1800');
    expect(r.camera.uv).toEqual([0.5, 410, 8]);
    expect(r).not.toHaveProperty('extra');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('edits without touching the original', () => { const n = setPath(base, 'camera.uv.0', 1); expect(n.camera.uv[0]).toBe(1); expect(base.camera.uv[0]).toBe(0); expect(n.grain).toBe(base.grain); });
});
