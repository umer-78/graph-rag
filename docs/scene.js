// The hero's scene: every package in the corpus is a star, placed by graphrag/layout.py so that packages
// that depend on each other sit together. Asking a question lights up the packages it names, the edges the
// walk follows and the packages it reaches. Hover a star to read its name, click it to ask about it.
export default function map(s) {
  const { THREE, live, night, lite, root, tick, label, pick, plain, A, B, C, INK } = s;
  const m = live.map;
  if (!m) return;
  const N = m.ids.length, R = 3.1, group = new THREE.Group(), P = m.pos.map((p) => new THREE.Vector3(...p).multiplyScalar(R)), at = new Map(m.ids.map((id, i) => [id, i]));
  root.add(group);
  const calm = night ? new THREE.Color('#5d7fd6') : new THREE.Color('#5670b8'), faint = night ? new THREE.Color('#2b3a66') : new THREE.Color('#b9c4de'), named = C.clone(), hit = B.clone();
  const base = m.weight.map((w) => 0.026 + Math.sqrt(w) * 0.0125);

  const stars = plain(new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, lite ? 1 : 2), new THREE.MeshBasicMaterial({ color: 0xffffff }), N));
  stars.frustumCulled = false;
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), size = Float32Array.from(base), K = new THREE.Color(), now = m.weight.map(() => faint.clone());
  for (let i = 0; i < N; i++) { stars.setMatrixAt(i, M.compose(P[i], Q, V.setScalar(base[i]))); stars.setColorAt(i, faint); }
  group.add(stars);

  // dependencies, all of them, as hairlines
  const E = m.edges, line = new THREE.BufferGeometry(), lp = new Float32Array(E.length * 6), lc = new Float32Array(E.length * 8);
  E.forEach(([a, b], i) => { P[a].toArray(lp, i * 6); P[b].toArray(lp, i * 6 + 3); });
  line.setAttribute('position', new THREE.BufferAttribute(lp, 3));
  line.setAttribute('color', new THREE.BufferAttribute(lc, 4));
  const wires = new THREE.LineSegments(line, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
  group.add(wires);

  // the edges a question follows, as rods, with beads running the way the walk goes
  const MOST = 200, rods = plain(new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6), new THREE.MeshBasicMaterial({ color: hit }), MOST));
  rods.count = 0;
  rods.frustumCulled = false;
  group.add(rods);
  const beads = s.points(MOST, named, lite ? 0.2 : 0.17, 1), bp = beads.geometry.attributes.position.array;
  beads.userData.loose = true;
  bp.fill(999);
  group.add(beads);

  const tags = Array.from({ length: lite ? 7 : 13 }, () => { const t = { v: new THREE.Vector3() }; t.obj = new THREE.Object3D(); group.add(t.obj); t.tag = label('', t.obj, { dy: -16, shy: true }); t.tag.on = false; return t; });
  const tip = new THREE.Object3D();
  group.add(tip);
  const tipTag = label('', tip, { dy: -18, cls: 'big' });
  tipTag.on = false;
  pick(stars, (h) => live.pick?.(m.ids[h.instanceId]), (h) => {
    tipTag.on = !!h;
    if (h) { tip.position.copy(P[h.instanceId]); tipTag.text = m.names[h.instanceId]; }
  });

  let shown = null, state = new Uint8Array(N), rows = [], busy = 0;
  const aim = new THREE.Quaternion(), spin = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), FRONT = new THREE.Vector3(0.05, 0.12, 1).normalize();
  let zoom = 1.25, slow = 0;
  const hubs = m.weight.map((w, i) => [w, i]).sort((a, b) => b[0] - a[0]).slice(0, tags.length).map((x) => x[1]);

  function show(f) {
    shown = f;
    state = new Uint8Array(N);
    const has = f && (f.named.length || f.found.length);
    f?.found.forEach((id) => { state[at.get(id)] = 1; });
    f?.named.forEach((id) => { state[at.get(id)] = 2; });
    rows = (f?.edges || []).slice(0, MOST).map(([a, b]) => [P[at.get(a)], P[at.get(b)]]);
    rows.forEach(([a, b], i) => {
      V.subVectors(b, a);
      const len = V.length();
      Q.setFromUnitVectors(UP, V.normalize());
      rods.setMatrixAt(i, M.compose(a.clone().add(b).multiplyScalar(0.5), Q, new THREE.Vector3(rows.length > 60 ? 0.006 : 0.013, len, rows.length > 60 ? 0.006 : 0.013)));
    });
    rods.count = rows.length;
    rods.instanceMatrix.needsUpdate = true;
    E.forEach(([a, b], i) => {
      const on = has ? 0.1 : night ? 0.24 : 0.3;
      K.copy(calm);
      for (const k of [0, 4]) lc.set([K.r, K.g, K.b, on], i * 8 + k);
    });
    line.attributes.color.needsUpdate = true;
    const list = has ? [...f.named, ...[...f.found].sort((x, y) => m.weight[at.get(y)] - m.weight[at.get(x)])].filter((x, i, all) => all.indexOf(x) === i).map((id) => at.get(id)) : hubs;
    tags.forEach((t, i) => {
      const n = list[i];
      t.tag.on = n !== undefined;
      if (n === undefined) return;
      t.obj.position.copy(P[n]);
      t.tag.text = m.names[n];
      t.tag.dy = state[n] === 2 ? (lite ? -23 : -30) : -17;
      t.tag.cls = has ? (state[n] === 2 ? 'big' : '') : 'dim';
    });
    if (has) {        // bring what was asked about round to the front
      V.set(0, 0, 0);
      const about = f.kind === 'chain' ? f.found : f.named;
      about.forEach((id) => V.add(P[at.get(id)]));
      if (V.length() > 0.05) aim.setFromUnitVectors(V.normalize(), FRONT);
      zoom = f.kind === 'impact' ? 1.3 : 1.5;
    } else zoom = 1.25;
    busy = 1.4;
  }
  show(null);

  tick.push((t, dt) => {
    if (live.focus !== shown) show(live.focus || null);
    if (shown) { group.quaternion.slerp(aim, 1 - Math.exp(-dt * 3.2)); slow = 0; } else { slow = Math.min(1, slow + dt); spin.setFromAxisAngle(UP, dt * 0.07 * slow); group.quaternion.premultiply(spin); }
    group.scale.setScalar(group.scale.x + (zoom - group.scale.x) * (1 - Math.exp(-dt * 3)));
    if (busy > 0 || shown) {
      busy -= dt;
      const k = 1 - Math.exp(-dt * 7);
      for (let i = 0; i < N; i++) {
        const st = state[i], want = st === 2 ? named : st === 1 ? hit : shown ? faint : m.weight[i] ? calm : faint;
        now[i].lerp(want, k);
        size[i] += ((st === 2 ? Math.max(base[i], 0.11) * 1.4 : st === 1 ? Math.max(Math.min(base[i], 0.11), 0.045) * 1.1 : shown ? base[i] * 0.75 : base[i]) * (st === 2 ? 1 + Math.sin(t * 4) * 0.08 : 1) - size[i]) * k;
        stars.setMatrixAt(i, M.compose(P[i], Q.identity(), V.setScalar(size[i])));
        stars.setColorAt(i, now[i]);
      }
      stars.instanceMatrix.needsUpdate = stars.instanceColor.needsUpdate = true;
    }
    for (let i = 0; i < MOST; i++) {
      if (i >= rows.length) { bp[i * 3] = 999; continue; }
      const u = (t * 0.55 + (i % 7) / 7) % 1, [a, b] = rows[i], e = shown?.back ? 1 - u : u;
      bp[i * 3] = a.x + (b.x - a.x) * e; bp[i * 3 + 1] = a.y + (b.y - a.y) * e; bp[i * 3 + 2] = a.z + (b.z - a.z) * e;
    }
    beads.geometry.attributes.position.needsUpdate = true;
  });
}
