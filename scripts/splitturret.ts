// Cuts the turret out of a one-mesh .glb into its own node named 'turret', so the viewer can turn it. Rewrites the file.
// A connected piece of the mesh belongs to the turret when its middle is above <minY> (model units, +y up, +z front).
// usage: node scripts/splitturret.ts <file.glb> <minY> <pivotZ>
//   done: scorpion 0.15 -0.05, warthog 0.195 -0.05
import { readFileSync, writeFileSync } from 'node:fs';
const [file, minY, pivotZ] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
if (!file || !Number.isFinite(minY) || !Number.isFinite(pivotZ)) throw new Error('usage: splitturret.ts <file.glb> <minY> <pivotZ>');
const b = readFileSync(file), jsonLen = b.readUInt32LE(12), j = JSON.parse(b.toString('utf8', 20, 20 + jsonLen));
if (j.nodes.length !== 1 || j.meshes.length !== 1) throw new Error(`${file}: expected one node and one mesh (already split?)`);
let bin = b.subarray(28 + jsonLen, 28 + jsonLen + b.readUInt32LE(20 + jsonLen));

const read = (i: number, comps: number): number[] => {
  const a = j.accessors[i], v = j.bufferViews[a.bufferView], at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const size = { 5123: 2, 5125: 4, 5126: 4 }[a.componentType as 5123]!, stride = v.byteStride ?? size * comps, out: number[] = [];
  for (let k = 0; k < a.count; k++) for (let c = 0; c < comps; c++) {
    const o = at + k * stride + c * size;
    out.push(a.componentType === 5126 ? bin.readFloatLE(o) : size === 2 ? bin.readUInt16LE(o) : bin.readUInt32LE(o));
  }
  return out;
};
const addIndices = (idx: number[]): number => {
  const pad = Buffer.alloc((4 - (bin.length % 4)) % 4), data = Buffer.from(new Uint32Array(idx).buffer);
  j.bufferViews.push({ buffer: 0, byteOffset: bin.length + pad.length, byteLength: data.length, target: 34963 });
  bin = Buffer.concat([bin, pad, data]);
  return j.accessors.push({ bufferView: j.bufferViews.length - 1, componentType: 5125, count: idx.length, type: 'SCALAR' }) - 1;
};

const hull: object[] = [], turret: object[] = [];
for (const p of j.meshes[0].primitives) {
  const pos = read(p.attributes.POSITION, 3), idx = p.indices === undefined ? Array.from({ length: pos.length / 3 }, (_, i) => i) : read(p.indices, 1);
  // pieces: triangles that share a corner position
  const ids = new Map<string, number>(), parent: number[] = [];
  const find = (x: number): number => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  const corner = idx.map((i) => {
    const key = [0, 1, 2].map((c) => pos[i * 3 + c].toFixed(4)).join();
    if (!ids.has(key)) { ids.set(key, parent.length); parent.push(parent.length); }
    return ids.get(key)!;
  });
  for (let t = 0; t < corner.length; t += 3) { parent[find(corner[t])] = find(corner[t + 1]); parent[find(corner[t + 1])] = find(corner[t + 2]); }
  const lo = new Map<number, number>(), hi = new Map<number, number>();
  idx.forEach((i, k) => { const r = find(corner[k]), y = pos[i * 3 + 1]; lo.set(r, Math.min(lo.get(r) ?? y, y)); hi.set(r, Math.max(hi.get(r) ?? y, y)); });
  const parts: [number[], number[]] = [[], []];
  idx.forEach((i, k) => { const r = find(corner[k]); parts[(lo.get(r)! + hi.get(r)!) / 2 > minY ? 1 : 0].push(i); });
  if (parts[0].length) hull.push({ ...p, indices: addIndices(parts[0]) });
  if (parts[1].length) turret.push({ ...p, indices: addIndices(parts[1]) });
  console.log(`hull ${parts[0].length / 3} triangles, turret ${parts[1].length / 3}`);
}
if (!hull.length || !turret.length) throw new Error('nothing to split at that height');
j.meshes = [{ primitives: hull }, { primitives: turret }];
// turret node sits on the pivot; its child moves the mesh back, so rotating the node turns it about the pivot
j.nodes = [{ ...j.nodes[0], mesh: 0, children: [1] }, { name: 'turret', translation: [0, 0, pivotZ], children: [2] }, { mesh: 1, translation: [0, 0, -pivotZ] }];
j.buffers[0].byteLength = bin.length;
const text = Buffer.from(JSON.stringify(j)), js = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]), bn = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
const u32 = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer);
writeFileSync(file, Buffer.concat([u32(0x46546c67, 2, 28 + js.length + bn.length, js.length, 0x4e4f534a), js, u32(bn.length, 0x004e4942), bn]));
