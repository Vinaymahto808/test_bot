/* Neha's live mouth: voice -> which REAL filmed mouth to show (face/real_work/lips, 2026-12-15).
   const lips = await NehaLips.load({ model: "/…/neha_lips.json", sprite: "/…/neha_mouths_hd.webp" });   // null when a file is missing: keep the old mouth
   NehaLips.make({ model, sprite }) -> same, from a parsed json and an ImageBitmap / <img>.
   lips.hear(analyser, now, delay)  every animation frame while she speaks; delay = seconds the SOUND is held back behind that analyser (0, 0.08, 0.12 ...)
   lips.hear(null, now)             nobody speaks / no voice: the mouth closes
   lips.draw(ctx, now)              one drawImage in card px (640 x 892); the caller has set the head-track transform. Box: lips.box
   lips.state  { cell, gap, width, chin, open, closed }   chin = card px the chin is below its place at rest
   lips.analyse(samples, rate)      whole clip ahead of time -> track; lips.follow(track, seconds, now) instead of hear(): no sound delay needed */
(function (root) {
  "use strict";
  /* 2026-12-16 owner: the mouth ~15 % calmer, softer peaks; 14:35 + 14:40 "mouth opens too much", "jaw and lips less": openings and jaw drop about half, fewer lip changes (fj, j0 = cost of a low jaw). ?mouth=0 as before */
  const SOFT = typeof location !== "undefined" && /[?&]mouth=0(&|$)/.test(location.search) ? { soft: 1, fg: 0, g0: 99, fw: 0, w0: 99, cb: 0 } : { soft: 0.5, fg: 24, g0: 8, fw: 4, w0: 5, cb: 1.8, fj: 24, j0: 4, ine: 0.24, sw: 0.4 };
  /* 2026-12-16 17:00 owner "the mouth opens too much, lips and jaw are not right": SOFT.soft shrank towards the AVERAGE mouth, which is half open with teeth, so she never closed (m/b/p) and hopped between
     distant mouths. NEW: the voice's mouth is scaled towards the CLOSED lips (amp), p of the net closes them, and the mouth glides (tau) instead of hopping. ?mouth=1 = the setting before this */
  const OLD = typeof location !== "undefined" && /[?&]mouth=[01](&|$)/.test(location.search), NEW = { amp: 0.52, tau: 0.02, tauc: 0.01, c0: 0.15, c1: 0.4, gl: 5, op: 1, qh: 0.03, soft: 1, fg: 5, g0: 14, fw: 0, w0: 99, cb: 0, fj: 5, j0: 8, ine: 0.25, sw: 0.15 };
  /* 2026-12-16 18:00 owner "the mouth must look like a real person speaking": root cause = the mouth jumped 12-15 times a second from one photo to another and stood still in between (chin up to 10 px in
     one picture, smile <-> round). MORPH: the voice's mouth is a SHAPE (124 points on lips, chin, skin: mesh in neha_lips.json), moving a little in every picture; the photo nearest to it is bent onto that shape,
     and a change of photo is dissolved only after both lie on the same lips, so there is never a second pair of lips. ?morph=0 = photos only, as before. No WebGL: the same */
  const MORPH = { tz: 0.016, tv: 0.02, tc: 0.011, tj: 0.045, pr: 0, g1: 11, g2: 0.45, ts: 0.05, fade: 60, keep: 170, hys: 2.5, tp: 1.4, tg: 0.8, sh0: 0.5, sh1: 9, st: 1.35, use: [0, 8, 50, 62, 118, 58, 83, 78, 81, 173, 74, 57, 130, 59, 4, 148, 149, 51, 13, 17, 113, 119, 54, 2, 145, 112, 40, 111, 170, 108, 22, 61, 140, 82], amp: 0.47 }, MON = !OLD && !(typeof location !== "undefined" && /[?&]morph=0(&|$)/.test(location.search));
  /* 2026-12-16 22:30 owner "deeper: the whole chain from sound to lips". Measured against her own film with the phonemes of two real calls: m/b/p shut 69-83 % (film 95 %), "oo" against "ee" only 4-6 px
     apart (film 23 px), 100 ms late. Causes: the live voice gave the net nothing to hear ahead; "open less" had shrunk the WHOLE shape to 47 %, rounding too. PHON: a second small net hears which
     lip sound it is (m b p | f v | u w | o | a | e | i | s sh ch | other | rest; taught by phonemes of her own voice), the first one gives the shape in full; only the OPENING is held back (knee), shut lips,
     lip on teeth and rounding are put exactly. ?phon=0 = the mouth before this */
  const PH = { g1: 7.5, g2: 0.36, gx: 15.5, sg: 4.5, b0: 0.2, b1: 0.46, u: 1.05, o: 0.6, f: 0.85, r0: 0.55, r1: 0.9, cU: 89, cO: 74, cF: 124, tv: 0.016, tc: 0.011, tj: 0.026, use: [0, 8, 91, 89, 58, 25, 151, 124, 49, 50, 62, 118, 12, 27, 74, 173, 81, 78, 59, 57, 130, 23, 4, 148, 149, 119, 51, 17, 13, 54, 145] }, PHON = MON && !(typeof location !== "undefined" && /[?&]phon=0(&|$)/.test(location.search));
  const IN = !(typeof location !== "undefined" && /[?&]lipin=0(&|$)/.test(location.search));
  const FN = 1024, HOP = 0.02;
  const dec = ([k, s]) => { const b = typeof atob === "function" ? atob(s) : Buffer.from(s, "base64").toString("binary"), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return Float32Array.from(new Int16Array(u.buffer), (v) => v * k); };
  const WIN = Float64Array.from({ length: FN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FN - 1)));
  const TW = []; for (let L = 2; L <= FN; L <<= 1) { const h = L >> 1, c = new Float64Array(h), s = new Float64Array(h); for (let k = 0; k < h; k++) { c[k] = Math.cos((-2 * Math.PI * k) / L); s[k] = Math.sin((-2 * Math.PI * k) / L); } TW.push([L, h, c, s]); }
  const re = new Float64Array(FN), im = new Float64Array(FN), pw = new Float64Array(FN / 2 + 1);
  function spectrum(x, at) {
    for (let i = 0; i < FN; i++) { const j = at + i; re[i] = j >= 0 && j < x.length ? x[j] * WIN[i] : 0; } im.fill(0);
    for (let i = 1, j = 0; i < FN; i++) { let b = FN >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
    for (const [L, h, c, s] of TW) for (let k = 0; k < h; k++) { const a = c[k], d = s[k]; for (let i = k; i < FN; i += L) { const x1 = re[i + h] * a - im[i + h] * d, y1 = re[i + h] * d + im[i + h] * a; re[i + h] = re[i] - x1; im[i + h] = im[i] - y1; re[i] += x1; im[i] += y1; } }
    let t = 0; for (let i = 0; i <= FN / 2; i++) t += pw[i] = (re[i] * re[i] + im[i] * im[i]) / FN; return t / (FN / 2 + 1);
  }
  // ---- the moving shape: one triangle net over all photos (face/real_work/lips/morph)
  function mesher(M, sprite, cells, o) {
    const E = M.mesh, n = E.n, dim = M.dim, nc = M.closed.length, V = dec(E.v), W = dec(E.w), B = M.box, A = E.at, cols = M.cols, rows = Math.ceil(nc / cols), b = typeof atob === "function" ? atob(E.t) : Buffer.from(E.t, "base64").toString("binary"), T0 = Array.from(b, (c) => c.charCodeAt(0)), tri = []; for (let i = 0; i < T0.length; i += 3) tri.push(T0.slice(i, i + 3)); const inner = (t) => t.every((v) => v >= 20 && v < 40), T = Uint16Array.from([...tri.filter((t) => !inner(t)), ...tri.filter(inner)].flat()), NI = 3 * tri.filter(inner).length;
    const N2 = n * 2, cur = new Float32Array(V.subarray(0, N2)), to = new Float32Array(N2), was = new Float32Array(cur), sp = new Float32Array(N2), tmax = Math.max(...E.teeth), GP = Float32Array.from({ length: nc }, (_, j) => V[(j * n + A.lo) * 2 + 1] - V[(j * n + A.up) * 2 + 1]), g0 = GP[0];
    const teeth = E.teeth.map((t) => t / tmax), X = { ok: true, o, cell: 0, old: 0, u: 1, rev: 0, still: true, g: { gap: 0, width: 0, chin: 0 }, cur, changes: 0 }; let at = 0, since = -1e9, shutT = 0, shutTill = 0;
    const geo = () => { X.g.gap = Math.max(0, cur[A.lo * 2 + 1] - cur[A.up * 2 + 1] - g0); X.g.width = cur[A.r * 2] - cur[A.l * 2]; X.g.chin = cur[A.chin * 2 + 1] - V[A.chin * 2 + 1]; };
    const swap = (j, now, quick) => { X.old = X.cell; X.cell = j; X.u = 0; X.q = !!quick; since = now; X.changes++; };
    X.snap = (j) => { cur.set(V.subarray(j * N2, j * N2 + N2)); X.cell = X.old = j; X.u = 1; X.rev++; geo(); };
    /* z = the voice's mouth (latent), null = nobody speaks, j >= 0 = go to photo j exactly */
    const NL = 40, dd = (v) => Math.max(0, Math.min(1, v)), s3 = (v) => { v = dd(v); return v * v * (3 - 2 * v); }, pull = (c, w, wx) => { if (w > 0) for (let k = 0, b = c * N2; k < N2; k += 2) { to[k] += (V[b + k] - to[k]) * wx; to[k + 1] += (V[b + k + 1] - to[k + 1]) * w; } };
    const shapeOf = (q) => {   // to = the full shape of the first net: the opening through the knee (up-down only, the width stays), then what this sound must look like
      const gp = Math.max(0.01, to[A.lo * 2 + 1] - to[A.up * 2 + 1] - g0), h = Math.min(o.gx, gp > o.g1 ? o.g1 + (gp - o.g1) * o.g2 : gp), f = h / gp; if (f < 1) for (let k = 1; k < N2; k += 2) to[k] = V[k] + (to[k] - V[k]) * f;
      const ro = dd(q[3] * o.o), ru = dd(q[2] * o.u), rf = dd(q[1] * o.f), rr = s3((q[9] - o.r0) / (o.r1 - o.r0)), rr2 = s3((q[0] - o.b0) / (o.b1 - o.b0)); if (rr2 > 0.85) shutTill = at + 55; const rb = at < shutTill ? Math.max(rr2, 0.97) : rr2;   /* shut lips stay shut for two pictures at least */ pull(o.cO, ro, ro); pull(o.cU, ru, ru); pull(o.cF, rf, rf * 0.6); pull(0, rr, rr); pull(0, rb, rb * 0.55); X.rb = rb; };
    X.move = (now, z, j, q) => {
      const dt = Math.min(0.06, Math.max(0.001, (now - at) / 1000)); at = now; const goal = j >= 0 ? j : z ? -1 : 0; let tv = o.tv, tj = o.tj;
      if (goal >= 0) { to.set(V.subarray(goal * N2, goal * N2 + N2)); if (j < 0) tv = tj = o.ts; else tv = tj = 0.025; }
      else { to.set(V.subarray(0, N2)); for (let i = 0; i < dim; i++) { const d = z[i] - cells[i]; if (d) for (let k = 0, q = i * N2; k < N2; k++) to[k] += d * W[q + k]; }
        if (q) shapeOf(q); const gp = to[A.lo * 2 + 1] - to[A.up * 2 + 1] - g0, f = !q && gp > o.g1 ? (o.g1 + (gp - o.g1) * o.g2) / gp : 1; if (f < 1) for (let k = 0; k < N2; k++) to[k] = V[k] + (to[k] - V[k]) * f;   // a wide open mouth: softly held back, all of it together
        if (o.pr) for (let k = 0; k < N2; k++) { const v = (to[k] - was[k]) / dt; was[k] = to[k]; sp[k] += (v - sp[k]) * (1 - Math.exp(-dt / 0.02)); to[k] += sp[k] * o.pr; } }
      if (goal < 0 && to[A.lo * 2 + 1] - to[A.up * 2 + 1] < cur[A.lo * 2 + 1] - cur[A.up * 2 + 1]) tv = o.tc;   // lips meet quicker than they part (m, b, p)
      const a = 1 - Math.exp(-dt / tv), aj = 1 - Math.exp(-dt / tj); let far = 0; for (let k = 0; k < N2; k++) { const p = k >> 1, d = to[k] - cur[k], m = Math.abs(d); if (m > far) far = m; cur[k] += d * (p >= E.jaw[0] && p < E.jaw[1] ? aj : a); } geo();
      if (X.u < 1) { X.u = Math.min(1, X.u + (dt * 1000) / (X.q && q ? 34 : o.fade)); X.rev++; }
      shutT = X.g.gap < 1.5 ? shutT || now : 0; const pull = GP[X.cell] - g0 < 4 && X.g.gap > 1;
      /* 2026-12-16 m, b, p: the mesh was shut but the photo on it was still an open mouth pressed flat, a strip of teeth between the lips, for 130 ms (longer than the sound). The sound itself now calls the photo with really shut lips, at once */
      if (q && goal < 0 && X.rb > 0.6 && X.g.gap < o.sg && GP[X.cell] - g0 > 3) swap(0, now, true);
      if (X.u >= 1 || pull && goal < 0) {
        if (goal >= 0) { if (X.cell !== goal && (GP[goal] - g0 > 3 || X.g.gap < 3)) swap(goal, now); }
        else {   // the photo nearest to the wanted mouth; kept as long as it is good enough; much teeth cost more; shut lips cannot be pulled open, so they are left at once
          const gp = to[A.lo * 2 + 1] - to[A.up * 2 + 1] - g0, cost = (c) => { const sx = gp / Math.max(1, GP[c] - g0); let e = o.tp * teeth[c] * teeth[c] + (sx > 1.2 ? 12 * Math.min(3, sx - 1.2) : 0) + 0 + o.tg * Math.max(0, (gp - (GP[c] - g0)) / Math.max(4, gp)) ** 2 * 10 + o.tg * Math.max(0, (GP[c] - g0 - gp) / Math.max(4, GP[c] - g0)) ** 2 * 10 + (M.closed[c] && gp > 3 ? 9 : 0); if (q) { let m = 0; for (let k = 0, b = c * N2; k < NL * 2; k++) { const d = V[b + k] - to[k]; m += d * d; } return e + (o.ms || 0.55) * m / NL; } for (let i = 0, q = c * dim; i < dim; i++) { const d = cells[q + i] - z[i]; e += d * d; } return e; };
          const stuck = pull || GP[X.cell] - g0 < 3 && gp > 2, c0 = cost(X.cell); if (gp < 1 && X.g.gap < 1.5) { if (GP[X.cell] - g0 > 3 && now - shutT > 130) swap(0, now, true); } else if ((now - since > o.keep || stuck || Math.max(gp, X.g.gap) > o.st * (GP[X.cell] - g0) + 1) && (gp > 1.5 || pull)) { let b = -1, bc = 1e9; for (const c of o.use) { const e = cost(c); if (e < bc) { bc = e; b = c; } } if (b !== X.cell && (stuck || bc < c0 - o.hys || Math.max(gp, X.g.gap) > o.st * (GP[X.cell] - g0) + 1 && bc < c0)) swap(b, now, GP[X.cell] - g0 < 4); }
        }
      }
      if (far > 0.04) X.rev++; X.still = far < 0.6 && X.u >= 1 && (goal < 0 || X.cell === goal);
    };
    if (typeof document === "undefined" || !sprite) return X;
    try {
      const cv = document.createElement("canvas"), w = cv.width = Math.round(sprite.width / cols), h = cv.height = Math.round(sprite.height / rows), gl = cv.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, preserveDrawingBuffer: true });
      if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < Math.max(sprite.width, sprite.height)) throw 0;
      const sh = (t, x) => { const s = gl.createShader(t); gl.shaderSource(s, x); gl.compileShader(s); return s; }, pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, "attribute vec2 p,a,b;uniform vec2 s,g,ca,cb;varying vec2 u,v;void main(){u=(ca+clamp(a/s,.003,.997))/g;v=(cb+clamp(b/s,.003,.997))/g;gl_Position=vec4(p.x/s.x*2.-1.,1.-p.y/s.y*2.,0.,1.);}"));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, "precision mediump float;varying highp vec2 u,v;uniform sampler2D t;uniform float m,d;void main(){vec4 c=mix(texture2D(t,u),texture2D(t,v),m);gl_FragColor=vec4(c.rgb*d,c.a);}")); gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw 0; gl.useProgram(pr);
      const L = ["p", "a", "b"].map((k) => gl.getAttribLocation(pr, k)), U = {}; for (const k of ["s", "g", "ca", "cb", "m", "d"]) U[k] = gl.getUniformLocation(pr, k); L.forEach((l) => gl.enableVertexAttribArray(l)); const bv = gl.createBuffer(), bp = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bv); gl.bufferData(gl.ARRAY_BUFFER, V, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, T, gl.STATIC_DRAW); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sprite); gl.uniform2f(U.s, B[2], B[3]); gl.uniform2f(U.g, cols, rows); gl.viewport(0, 0, w, h); if (gl.getError()) throw 0;
      cv.addEventListener("webglcontextlost", () => { X.ok = false; }); let drawn = -1;
      X.draw = (ctx) => { if (drawn !== X.rev) { drawn = X.rev; gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.bindBuffer(gl.ARRAY_BUFFER, bp); gl.bufferData(gl.ARRAY_BUFFER, cur, gl.DYNAMIC_DRAW); gl.vertexAttribPointer(L[0], 2, gl.FLOAT, false, 0, 0); gl.bindBuffer(gl.ARRAY_BUFFER, bv); gl.vertexAttribPointer(L[1], 2, gl.FLOAT, false, 0, X.old * N2 * 4); gl.vertexAttribPointer(L[2], 2, gl.FLOAT, false, 0, X.cell * N2 * 4);
        gl.uniform2f(U.ca, X.old % cols, Math.floor(X.old / cols)); gl.uniform2f(U.cb, X.cell % cols, Math.floor(X.cell / cols)); gl.uniform1f(U.m, X.u * X.u * (3 - 2 * X.u)); gl.uniform1f(U.d, 1); gl.drawElements(gl.TRIANGLES, T.length - NI, gl.UNSIGNED_SHORT, 0);
        const q = Math.min(1, X.g.gap / o.sh1); if (X.q) gl.uniform1f(U.m, 1); gl.uniform1f(U.d, o.sh0 + (1 - o.sh0) * q * q * (3 - 2 * q)); gl.drawElements(gl.TRIANGLES, NI, gl.UNSIGNED_SHORT, (T.length - NI) * 2); } /* teeth behind nearly shut lips lie in shadow */ ctx.drawImage(cv, B[0], B[1], B[2], B[3]); };
    } catch (e) { X.ok = false; }
    return X;
  }
  function make({ model: M, sprite }) {
    if (!M || M.v !== 1 || (sprite && sprite.width && Math.round(sprite.width / M.cols) < 8)) return null;
    const nb = M.edges.length - 2, C = nb + 1, W = M.width, dil = M.dil, conv = M.conv.map((l) => ({ w: dec(l.w), b: dec(l.b) })), head = { w: dec(M.head.w), b: dec(M.head.b) }, mm = dec(M.mm), ss = dec(M.ss), dim = M.dim, nc = M.closed.length;
    const cells = dec(M.cells), cal = M.leads.map((l) => ({ lead: l.lead, at: l.at, mean: dec(l.mean), gain: dec(l.gain), clo: l.clo })), P = Object.assign({}, M.p, OLD ? SOFT : NEW, root.NEHA_SOFT || {}), shape = M.shape, cw = sprite ? sprite.width / M.cols : 0, ch = sprite ? sprite.height / Math.ceil(nc / M.cols) : 0;
    const ws = Array.from(shape.width).sort((a, b) => a - b), wm = ws[nc >> 1]; const D2 = new Float32Array(nc * nc); for (let a = 0; a < nc; a++) for (let b = 0; b < nc; b++) { let t = 0; for (let k = 0; k < dim; k++) t += (cells[a * dim + k] - cells[b * dim + k]) ** 2; D2[a * nc + b] = t; }
    const PN = PHON && M.mesh && M.phon ? { conv: M.phon.conv.map((l) => ({ w: dec(l.w), b: dec(l.b) })), head: { w: dec(M.phon.head.w), b: dec(M.phon.head.b) }, mm: dec(M.phon.mm), ss: dec(M.phon.ss), leads: M.phon.leads } : null;
    const X = MON && M.mesh ? mesher(M, sprite, cells, Object.assign({}, MORPH, PN ? PH : {}, root.NEHA_MORPH || {})) : null; if (X) { P.amp = X.o.amp; P.tau = P.tauc = X.o.tz; }
    const far = Float32Array.from({ length: nc }, (_, j) => M.closed[j] ? -(P.cb || 0) : P.fg * Math.max(0, (shape.gap[j] - P.g0) / 10) ** 2 + P.fw * Math.max(0, (Math.abs(shape.width[j] - wm) - P.w0) / 10) ** 2 + (P.fj || 0) * Math.max(0, (shape.chin[j] - shape.chin[0] - (P.j0 || 0)) / 10) ** 2);   // the widest and the most pursed mouths cost more, the closed ones nothing
    let fb = null, fsr = 0;
    const bank = (sr) => { if (fsr === sr) return; fsr = sr; const e = M.edges; fb = []; for (let b = 0; b < nb; b++) { const w = []; let t = 0; for (let i = 0; i <= FN / 2; i++) { const f = (i * sr) / FN, v = Math.min((f - e[b]) / (e[b + 1] - e[b]), (e[b + 2] - f) / (e[b + 2] - e[b + 1])); if (v > 0) { w.push(i, v); t += v; } } if (!w.length) { w.push(Math.max(1, Math.round((e[b + 1] * FN) / sr)), 1); t = 1; } for (let i = 1; i < w.length; i += 2) w[i] /= t; fb.push(w); } };
    // ---- one stream = its own memory: conv rings, loudness peak, chosen mouth
    const fresh = () => { const n = dil.map((d, i) => ({ d, c: i ? W : C, r: Array.from({ length: 2 * d + 1 }, () => new Float32Array(i ? W : C)), p: 0 })); const s = { n, n2: PN && n.map((r) => ({ d: r.d, c: r.c, r: r.r.map((v) => new Float32Array(v.length)), p: 0 })), pk: -4.5, cell: 0, hold: 9, first: true, quiet: 0 }; return s; };
    function feat(s, x, at) {
      const mean = spectrum(x, at), e = Math.log10(mean + 1e-9); s.pk = Math.max(e, s.pk - 0.004, -4.5); const f = new Float32Array(C);
      for (let b = 0; b < nb; b++) { const w = fb[b]; let v = 0; for (let i = 0; i < w.length; i += 2) v += pw[w[i]] * w[i + 1]; f[b] = Math.max(-5, Math.min(1.5, Math.log10(v + 1e-9) - s.pk)); } f[nb] = Math.max(-5, Math.min(0.5, e - s.pk)); s.e = f[nb]; return f;
    }
    function net(s, f, sn = s.n, N = { conv, mm, ss }) {
      let x = new Float32Array(C); const conv = N.conv; for (let i = 0; i < C; i++) x[i] = (f[i] - N.mm[i]) / N.ss[i];
      for (let l = 0; l < dil.length; l++) {
        const n = sn[l], L = n.r.length, cin = n.c, w = conv[l].w, b = conv[l].b; if (s.first) for (const r of n.r) r.set(x); n.p = (n.p + 1) % L; n.r[n.p].set(x);
        const a = n.r[(n.p + 1) % L], m = n.r[(n.p + 1 + n.d) % L], y = new Float32Array(W);      // two dilations back, one back, now
        for (let o = 0; o < W; o++) { let v = b[o], q = o * cin * 3; for (let i = 0; i < cin; i++, q += 3) v += w[q] * a[i] + w[q + 1] * m[i] + w[q + 2] * x[i]; y[o] = v > 0 ? v : 0; }
        if (l) for (let o = 0; o < W; o++) y[o] += x[o]; x = y;
      }
      return x;
    }
    function step(s, x, at, k) {                                                              // one 20 ms hop: window = the FN samples from index at
      const f = feat(s, x, at); const y = net(s, f); if (!PN) s.first = false; const c = cal[k], z = new Float32Array(dim);
      for (let i = 0; i < dim; i++) { let v = head.b[c.at + i]; const q = (c.at + i) * W; for (let j = 0; j < W; j++) v += head.w[q + j] * y[j]; z[i] = c.mean[i] + (v - c.mean[i]) * c.gain[i] * P.gain * P.soft; }
      let v = head.b[c.clo]; for (let j = 0; j < W; j++) v += head.w[c.clo * W + j] * y[j]; const p = 1 / (1 + Math.exp(-v)); s.p = p; s.hold += HOP; s.quiet = s.e < P.qe ? s.quiet + HOP : 0;
      if (PN) {   // what kind of lip sound (PN), and the shape in full
        const y2 = net(s, f, s.n2, PN); let kk = 0; PN.leads.forEach((l, i) => { if (l <= c.lead + 0.001) kk = i; }); const q = s.q2 || (s.q2 = new Float32Array(10)); let m = 0; for (let i = 0; i < 10; i++) { let v = PN.head.b[kk * 10 + i]; const b = (kk * 10 + i) * W; for (let j = 0; j < W; j++) v += PN.head.w[b + j] * y2[j]; m += q[i] = Math.exp(v); } for (let i = 0; i < 10; i++) q[i] /= m;
        if (s.quiet > 0.06) for (let i = 0; i < 10; i++) q[i] = i === 9 ? 1 : 0; s.z = z; s.first = false; return s.cell;
      }
      if (P.amp) {   // scaled from the closed lips, closed by p, then gliding: closing is quicker than opening; op = in voice without a closure the lips stay a little apart
        const u = Math.max(0, Math.min(1, (p - P.c0) / (P.c1 - P.c0))), o = P.amp * (s.o = 1 - u * u * (3 - 2 * u)), was = s.q || (s.q = cells.slice(0, dim)); let dn = 0, dw = 0;
        for (let i = 0; i < dim; i++) { const r = cells[i]; z[i] = s.quiet > P.qh ? r : r + (z[i] - r) * o; dn += (z[i] - r) ** 2; dw += (was[i] - r) ** 2; }
        const a = 1 - Math.exp(-HOP / (dn < dw ? P.tauc : P.tau)); for (let i = 0; i < dim; i++) z[i] = was[i] += (z[i] - was[i]) * a;
      } s.z = z;
      if (s.hold >= P.hold - 1e-6) {
        const rest = s.quiet >= P.qt - 1e-9, pen = p > P.clt ? p * 4 * P.cl : 0, cl = (1 - p) * 4 * P.cl, pr = s.cell; let best = 1e9, bj = pr;
        for (let j = 0; j < nc; j++) { let e = far[j] + P.ine * D2[j * nc + pr] - (j === pr ? P.sw : 0); if (rest) e += D2[j * nc]; else { if (P.amp) e += shape.gap[j] < 4 && s.quiet <= P.qh ? s.o * P.op : 0; else e += M.closed[j] ? cl : pen; for (let i = 0, q = j * dim; i < dim && e < best; i++) { const d = cells[q + i] - z[i]; e += d * d; } } if (e < best) { best = e; bj = j; } }
        if (bj !== pr) { s.cell = bj; s.hold = 0; }
      }
      return s.cell;
    }
    const pickLead = (d) => { let k = 0; cal.forEach((c, i) => { if (c.lead <= d + 0.021) k = i; }); return k; };
    // ---- live
    let S = fresh(), own = null, src = null, buf = null, next = 0, last = -1e9, shown = 0, closeAt = 0; const st = { cell: 0, gap: 0, width: 0, chin: 0, open: 0, closed: true };
    /* 2026-12-16 owner "the face response while speaking is not right": the live mouth was faded in over the closed lips of the clip while it was already open (two mouths at once).
       Now the closed mouth that equals the clip's lips comes first, then the shown mouth goes through her real mouths in between to the wanted one in PATH ms; the same way back
       before it is taken off. root.__hhMouth (GT): mode free = the voice, rest / film = cell GT.cell; snap = start from this cell at once; done = arrived. ?lipin=0 as before. */
    const GT = IN ? root.__hhMouth ||= { mode: "free", cell: 1, snap: -1, done: true, shown: 0 } : null, PATH = 100; let tgt = 0, from = 0, t0 = -1e9, mode = "free", cold = false, shutAt = -1, freeAt = -1e9;
    if (GT) { GT.gap = shape.gap; GT.n = nc;
      GT.step = (want, a, dt, own) => {   // split_hg.js, every frame: how far the live mouth lies on the clip (0..1)
        if (want) { if (a <= 0) GT.snap = own; a = Math.min(1, a + dt / 0.03); GT.mode = a >= 1 ? "free" : "rest"; } else if (GT.mode !== "rest") { GT.mode = "rest"; GT.done = false; } else if (a > 0 && (a < 1 || GT.done)) a = Math.max(0, a - dt / 0.04);
        GT.cell = own; return a; }; }
    const aim = (j) => { tgt = j; if (!GT) show(j); return j; };
    const glide = (goal) => {   // at most gl card px of opening (and 1.4 gl of width) per picture: the rest of the way through her real mouths in between
      const dg = shape.gap[goal] - shape.gap[shown], dw = shape.width[goal] - shape.width[shown], u = Math.min(1, P.gl / Math.max(Math.abs(dg), Math.abs(dw) / 1.4, 1e-6)); if (u >= 1) return goal;
      const gp = shape.gap[shown] + dg * u, wd = shape.width[shown] + dw * u; let b = goal, bc = 1e9; for (let i = 0; i < nc; i++) { if (i === shown) continue; const e = (1 - u) * D2[i * nc + shown] + u * D2[i * nc + goal] + 0.6 * (shape.gap[i] - gp) ** 2 + 0.15 * (shape.width[i] - wd) ** 2; if (e < bc) { bc = e; b = i; } }
      return Math.abs(shape.gap[goal] - shape.gap[b]) + Math.abs(shape.width[goal] - shape.width[b]) < Math.abs(dg) + Math.abs(dw) ? b : goal; };
    function put(now) {
      if (!GT) return; if (GT.snap >= 0) { show(from = GT.snap); GT.snap = -1; mode = ""; } if (GT.mode !== mode) { mode = GT.mode; from = shown; t0 = now; cold = mode === "free"; }
      let goal = mode === "free" ? tgt : GT.cell; const sh = M.closed[shown] && mode === "free"; if (!sh) shutAt = -1; else if (shutAt < 0) shutAt = now; else if (now - shutAt > 200) cold = true;   // after a pause she opens the same way
      if (cold && M.closed[goal] && M.closed[shown]) { t0 = now; from = goal = shown; }
      const u = Math.min(1, (now - t0 + 16) / PATH); if (u >= 1) { if (cold && !M.closed[goal]) cold = false; show(P.amp && mode === "free" ? glide(goal) : goal); } else { let b = goal, bc = 1e9; const gp = shape.gap[from] + (shape.gap[goal] - shape.gap[from]) * u, wd = shape.width[from] + (shape.width[goal] - shape.width[from]) * u; for (let i = 0; i < nc; i++) { const e = (1 - u) * D2[i * nc + from] + u * D2[i * nc + goal] + 0.25 * (shape.gap[i] - gp) ** 2 + 0.06 * (shape.width[i] - wd) ** 2; if (e < bc) { bc = e; b = i; } } show(b); }
      GT.done = u >= 1; GT.shown = shown; GT.at = now; }
    function mput(now) {   // the same with the moving shape
      if (GT && GT.snap >= 0) { X.snap(GT.snap); GT.snap = -1; } const free = !GT || GT.mode === "free"; X.move(now, free ? (talk ? S.z : null) : undefined, free ? -1 : GT.cell, PN && talk ? S.q2 : null); st.q = S.q2;
      const g = X.g; shown = st.cell = X.cell; st.gap = g.gap; st.width = g.width; st.chin = g.chin; st.open = Math.min(1, g.gap / 36); st.closed = g.gap < 1.5; st.rev = X.rev; if (GT) { GT.done = free || X.still; GT.shown = shown; GT.at = now; } }
    const show = (j) => { shown = st.cell = j; st.gap = shape.gap[j]; st.width = shape.width[j]; st.chin = shape.chin[j] - shape.chin[0]; st.open = Math.min(1, st.gap / 36); st.closed = !!M.closed[j]; return j; }; show(0);
    function shut(now) {                                                                       // no voice: to rest through a real half-shut mouth
      if (!tgt) { closeAt = now; return; } if (now - closeAt < 40) return; closeAt = now; let b = 0, bc = 1e9; for (let j = 0; j < nc; j++) { const e = D2[j * nc] + 0.8 * D2[j * nc + tgt]; if (j !== tgt && e < bc) { bc = e; b = j; } } aim(D2[b * nc] < D2[tgt * nc] ? b : 0); S.cell = tgt;
    }
    let talk = false; function hear(an, now, delay) { listen(an, now, delay); talk = !!an; X && X.ok ? mput(now) : put(now); }
    function listen(an, now, delay) {
      if (!an) { if (src) { src = null; S = Object.assign(fresh(), { cell: tgt }); } return shut(now); }
      const ac = an.context, sr = ac.sampleRate, t = ac.currentTime;
      if (src !== an || !own) {                                                                // a longer ear of our own behind the given analyser: a slow frame loses no sound
        src = an; S = Object.assign(fresh(), { cell: tgt }); own = an; if (an.fftSize < 4096) { if (an._nehaEar) own = an._nehaEar; else try { own = ac.createAnalyser(); own.fftSize = 8192; an.connect(own); an._nehaEar = own; } catch (e) { own = an; } } buf = new Float32Array(own.fftSize); next = t;
      }
      bank(sr); if (t < next) return; own.getFloatTimeDomainData(buf); let n = Math.floor((t - next) / HOP + 1e-9) + 1; const max = Math.max(1, Math.floor((buf.length / sr - FN / sr) / HOP)); if (n > max) { next += (n - max) * HOP; n = max; }
      const k = pickLead(delay || 0); for (let i = 0; i < n; i++, next += HOP) step(S, buf, Math.round(buf.length - FN - (t - next) * sr), k); aim(S.cell); closeAt = now;
    }
    // ---- a file known ahead: the best head, no delay of the sound
    function analyse(x, sr, opt) { bank(sr); const k = opt && opt.lead !== undefined ? pickLead(opt.lead) : pickLead(M.best), s = fresh(), hop = HOP * sr, n = Math.floor((x.length - hop) / hop) + 1, c = new Uint8Array(Math.max(0, n)); for (let i = 0; i < n; i++) { c[i] = step(s, x, Math.round((i + 1) * hop) - FN, k); if (opt && opt.trace) opt.trace(s); } return { cells: c, lead: cal[k].lead }; }
    function follow(tr, sec, now) { const i = Math.round((sec + tr.lead) / HOP) - 1; talk = i >= 0 && i < tr.cells.length; if (!talk) shut(now); else { aim(tr.cells[i]); closeAt = now; } X && X.ok ? mput(now) : put(now); }   /* neha_live 2026-12-22: the morph mouth follows a track too (popup's silent greeting) */
    function draw(ctx) { if (X && X.ok) return X.draw(ctx); const j = shown, B = M.box; ctx.drawImage(sprite, (j % M.cols) * cw, Math.floor(j / M.cols) * ch, cw, ch, B[0], B[1], B[2], B[3]); }
    /* neha_live 2026-12-22: a voice known ahead, played WITHOUT sound (the popup's silent greeting: no audio before the first tap).
       Same analysis as hear() (step on the samples, hop by hop), so the morph mouth moves exactly as if she were heard. */
    function mime(x, sr) { bank(sr); const k = pickLead(M.best), lead = cal[k].lead, hop = HOP * sr, n = Math.floor((x.length - hop) / hop) + 1, ms = fresh(); let i = 0, cell = 0;
      return (sec, now) => { const want = Math.round((sec + lead) / HOP) - 1; talk = want >= 0 && want < n;
        if (!talk) shut(now);
        else { while (i <= want && i < n) { cell = step(ms, x, Math.round((i + 1) * hop) - FN, k); i++; } S = ms; aim(cell); closeAt = now; }
        X && X.ok ? mput(now) : put(now); return talk; }; }
    return { hear, follow, analyse, mime, draw, mesh: X, stream: (x, sr, k) => { bank(sr); const s = fresh(); return (at) => { step(s, x, at, k || 0); return s; }; }, state: st, box: M.box, leads: M.leads.map((l) => l.lead), count: nc, cell: [cw, ch] };
  }
  async function load({ model, sprite }) {
    try {
      const [m, b] = await Promise.all([fetch(model).then((r) => (r.ok ? r.json() : null)), fetch(sprite).then((r) => (r.ok ? r.blob() : null)).then((x) => x && createImageBitmap(x))]); return m && b ? make({ model: m, sprite: b }) : null;
    } catch (e) { return null; }
  }
  const api = { make, load }; if (typeof module !== "undefined" && module.exports) module.exports = api; root.NehaLips = api;
})(typeof window !== "undefined" ? window : globalThis);
