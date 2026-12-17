// Rekenkern voor de 3D-swingweergave.
// Werkt los van three.js, zodat hij ook buiten de browser te testen is (node 3d/test.mjs).
//
// Wereldassen (zoals three.js): Y = omhoog, golfer kijkt naar +Z (naar de camera "van voren"),
// de speellijn loopt langs de X-as.
//
// Model (een benadering!): linkerarm + club vormen samen een stijve hefboom vanuit de schouder,
// die meedraait met de stand van de pols. De pols-stand komt uit de gyroscoop (quaternions),
// rechtgezet met de zwaartekracht in rust vlak voor de swing.

export const ARM_M = 0.6;     // schouder -> handen
export const CLUB_M = 1.0;    // handen -> clubhoofd
// Schaal van de gyroscoopwaarden in de bestanden. Draaiproef 17-12-2026: 1 volle ronde = ~360 graden,
// dus de waarden in de bestanden zijn al echte graden per seconde.
export let GYRO_SCHAAL = 1.0;
export function zetGyroSchaal(s) { GYRO_SCHAAL = s; }

// ---------------- Inlezen ----------------
export function leesCsv(tekst) {
  const kop = {};
  const t = [], gx = [], gy = [], gz = [], a = [], ax = [], ay = [], az = [];
  let heeftXyz = false;
  for (const ruw of tekst.split(/\r?\n/)) {
    const r = ruw.trim();
    if (!r) continue;
    if (r.startsWith('#')) {
      for (const m of r.matchAll(/(\w+)=([^\s]*)/g)) kop[m[1]] = m[2];
      continue;
    }
    if (r.startsWith('t_us')) { heeftXyz = r.includes('ax'); continue; }
    const d = r.split(';');
    if (d.length < 5) continue;
    t.push(+d[0]); gx.push(+d[1]); gy.push(+d[2]); gz.push(+d[3]); a.push(+d[4]);
    if (d.length >= 8) { ax.push(+d[5]); ay.push(+d[6]); az.push(+d[7]); } else heeftXyz = false;
  }
  return { kop, t, gx, gy, gz, a, ax, ay, az, heeftXyz: heeftXyz && ax.length === t.length };
}

// ---------------- Tempo-analyse (gelijk aan het programma op het bordje) ----------------
const BEGIN_DPS = 20, MIN_VERSN_G = 4.0, MIN_BACK_DPS = 100, SCHOK_G = 2.5;

export function analyseer(d) {
  const n = d.t.length, T = d.t, A = d.a;
  const W = T.map((_, i) => Math.hypot(d.gx[i], d.gy[i], d.gz[i]));
  const glad = i => { let s = 0; for (let k = -10; k <= 10; k++) s += W[Math.min(n - 1, Math.max(0, i + k))]; return s / 21; };
  const res = { geldig: false, reden: '' };
  // piek = hoogste draaisnelheid rond t = 0
  let piek = -1;
  for (let i = 0; i < n; i++) if (Math.abs(T[i]) < 5000 && (piek < 0 || W[i] > W[piek])) piek = i;
  if (piek < 0) { res.reden = 'geen piek'; return res; }
  const grens = 12;
  // 1) impact
  let van = piek, tot = piek;
  while (van > grens && T[piek] - T[van - 1] <= 250000) van--;
  while (tot < n - 1 && T[tot + 1] - T[piek] <= 60000) tot++;
  let impact = -1, schok = false, amax = 0, imax = van;
  for (let j = van; j <= tot; j++) {
    if (!schok && Math.abs(A[j] - A[j - 1]) > SCHOK_G) { impact = j; schok = true; }
    if (A[j] > amax) { amax = A[j]; imax = j; }
  }
  if (amax < MIN_VERSN_G) { res.reden = 'te weinig kracht'; return res; }
  if (!schok) {
    // Met een club zijn er soms twee pieken: halverwege de downswing (armen trekken) en onderaan (raakmoment).
    // Kies van de hoge pieken (>= 75% van de hoogste) degene die het dichtst bij de piek van de draaisnelheid ligt.
    const Ag = j => { let s = 0, c = 0; for (let k = -5; k <= 5; k++) { const m = j + k; if (m >= van && m <= tot) { s += A[m]; c++; } } return s / c; };
    // Een echte aparte piek: daarna zakt de kracht minstens 1 g voordat hij (eventueel) weer stijgt.
    const echtePiek = j => {
      const g = Ag(j);
      if (!(g > Ag(j - 1) && g >= Ag(j + 1))) return false;
      for (let m = j + 1; m <= tot; m++) { const h = Ag(m); if (h > g) return false; if (h < g - 1) return true; }
      return true;
    };
    let beste = -1;
    for (let j = van + 1; j < tot; j++) {
      if (Ag(j) < 0.75 * amax || !echtePiek(j)) continue;
      if (beste < 0 || Math.abs(T[j] - T[piek]) < Math.abs(T[beste] - T[piek])) beste = j;
    }
    if (beste >= 0) {
      // hoogste ruwe waarde in de buurt (±15 metingen) van de gekozen piek
      imax = beste;
      for (let j = Math.max(van, beste - 15); j <= Math.min(tot, beste + 15); j++) if (A[j] > A[imax]) imax = j;
      amax = A[imax];
    }
    let lo = imax, hi = imax;
    while (lo > van && A[lo - 1] >= amax - 0.3) lo--;
    while (hi < tot && A[hi + 1] >= amax - 0.3) hi++;
    impact = Math.floor((lo + hi) / 2);
  }
  // 2) omkeerpunt
  let top = -1, wmin = 1e9;
  for (let j = impact; j > grens && T[impact] - T[j] <= 800000; j--) {
    if (T[impact] - T[j] < 80000) continue;
    const w = glad(j);
    if (w < wmin) { wmin = w; top = j; }
  }
  if (top < 0) { res.reden = 'geen omkeerpunt'; return res; }
  // 3) backswing-piek
  let bpiek = top, bmax = 0;
  for (let j = top; j > grens && T[top] - T[j] <= 1500000; j--) { const w = glad(j); if (w > bmax) { bmax = w; bpiek = j; } }
  if (bmax < MIN_BACK_DPS) { res.reden = 'geen backswing'; return res; }
  // 4) begin
  let begin = bpiek;
  while (begin > grens && glad(begin) >= BEGIN_DPS && T[top] - T[begin] < 2500000) begin--;
  if (glad(begin) >= BEGIN_DPS) { res.reden = 'niet stil bij adres'; return res; }
  const back = (T[top] - T[begin]) / 1e6, down = (T[impact] - T[top]) / 1e6;
  Object.assign(res, { iBegin: begin, iTop: top, iImpact: impact, iPiek: piek, back, down, tempo: back / down, schok });
  if (back < 0.4 || back > 2.5) { res.reden = 'backswing-tijd vreemd'; return res; }
  if (down < 0.15 || down > 0.8) { res.reden = 'downswing-tijd vreemd'; return res; }
  res.geldig = true;
  return res;
}

// ---------------- Kleine vector- en quaternion-wiskunde ----------------
// quaternion = [w, x, y, z]; vector = [x, y, z]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

export function qMul(p, q) {
  return [
    p[0] * q[0] - p[1] * q[1] - p[2] * q[2] - p[3] * q[3],
    p[0] * q[1] + p[1] * q[0] + p[2] * q[3] - p[3] * q[2],
    p[0] * q[2] - p[1] * q[3] + p[2] * q[0] + p[3] * q[1],
    p[0] * q[3] + p[1] * q[2] - p[2] * q[1] + p[3] * q[0],
  ];
}
export function qNorm(q) { const l = Math.hypot(...q) || 1; return q.map(v => v / l); }
export function qRot(q, v) {  // draai vector v met quaternion q
  const r = qMul(qMul(q, [0, v[0], v[1], v[2]]), [q[0], -q[1], -q[2], -q[3]]);
  return [r[1], r[2], r[3]];
}
function qAsHoek(as, hoek) { const s = Math.sin(hoek / 2); return [Math.cos(hoek / 2), as[0] * s, as[1] * s, as[2] * s]; }
function qVanNaar(a, b) {  // kortste draaiing die eenheidsvector a op b legt
  const c = cross(a, b), d = dot(a, b);
  if (d < -0.999999) {
    const as = norm(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]));
    return [0, as[0], as[1], as[2]];
  }
  return qNorm([1 + d, c[0], c[1], c[2]]);
}
function qUitBasis(x, y, z) {  // rotatiematrix met kolommen x, y, z -> quaternion
  const m00 = x[0], m01 = y[0], m02 = z[0], m10 = x[1], m11 = y[1], m12 = z[1], m20 = x[2], m21 = y[2], m22 = z[2];
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [0.25 * s, (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s]; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [(m21 - m12) / s, 0.25 * s, (m01 + m10) / s, (m02 + m20) / s]; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m02 - m20) / s, (m01 + m10) / s, 0.25 * s, (m12 + m21) / s]; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m10 - m01) / s, (m02 + m20) / s, (m12 + m21) / s, 0.25 * s]; }
  return qNorm(q);
}

// Hoofdrichting van een reeks vectoren (grootste eigenvector van de som v*v^T)
function hoofdas(vs) {
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const v of vs) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += v[i] * v[j];
  let e = [0.577, 0.577, 0.577];
  for (let k = 0; k < 60; k++) e = norm([dot(C[0], e), dot(C[1], e), dot(C[2], e)]);
  return e;
}

// ---------------- Stand van de pols en baan van de club ----------------
export function bereken3d(d, an) {
  const n = d.t.length, T = d.t;
  const RAD = Math.PI / 180 * GYRO_SCHAAL;
  const iBegin = an.iBegin;

  // rustperiode vlak voor het begin: 400 ms tot 50 ms ervoor
  const rust = [];
  for (let i = 0; i < iBegin; i++) { const dt = T[iBegin] - T[i]; if (dt <= 400000 && dt >= 50000) rust.push(i); }
  if (rust.length < 20) for (let i = Math.max(0, iBegin - 60); i < iBegin; i++) rust.push(i);
  const gem = arr => rust.reduce((s, i) => s + arr[i], 0) / rust.length;
  const bias = [gem(d.gx), gem(d.gy), gem(d.gz)];  // nulpunt-afwijking van de gyroscoop
  const i0 = rust[rust.length - 1];                // startpunt: adres

  // draai-as van de swing in sensor-assen (hoofdrichting van de draaisnelheid tijdens de swing)
  const ws = [];
  for (let i = iBegin; i <= an.iImpact; i++) ws.push([d.gx[i] - bias[0], d.gy[i] - bias[1], d.gz[i] - bias[2]]);
  const nS = hoofdas(ws);

  let q0, cS, zwaartekracht = false;
  if (d.heeftXyz) {
    // zwaartekracht in rust: de versnellingsmeter wijst dan "omhoog" (in sensor-assen)
    const omhoogS = norm([gem(d.ax), gem(d.ay), gem(d.az)]);
    const omlaagS = scale(omhoogS, -1);
    // club hangt bij adres omlaag, binnen het swingvlak (loodrecht op de draai-as)
    cS = norm(sub(omlaagS, scale(nS, dot(omlaagS, nS))));
    const qG = qVanNaar(omhoogS, [0, 1, 0]);            // zet de sensor rechtop
    const cW = qRot(qG, cS);
    const yaw = Math.atan2(cW[0], cW[2]);               // draai om de verticaal zodat de club naar +Z wijst
    q0 = qMul(qAsHoek([0, 1, 0], -yaw), qG);
    zwaartekracht = true;
  } else {
    // Oude swings zonder richting van de zwaartekracht. Aanname: bij adres hangt de club
    // schuin naar voren-beneden (zoals een gewone golfhouding) en het swingvlak loopt langs de speellijn (X).
    // Welke kant van de pols "de club" is, weten we niet: we kiezen de sensor-as die het best in het swingvlak ligt.
    const kandidaten = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0]];
    let best = kandidaten[0], bestW = -1;
    for (const k of kandidaten) { const p = sub(k, scale(nS, dot(k, nS))); if (len(p) > bestW) { bestW = len(p); best = p; } }
    cS = norm(best);
    const cW = norm([0, -0.85, 0.5]);                    // club bij adres: naar beneden en naar voren
    const nW = norm(cross([1, 0, 0], cW));               // swingvlak bevat de speellijn
    const qSensorBasis = qUitBasis(nS, cS, cross(nS, cS)); // basis -> sensor
    const inv = [qSensorBasis[0], -qSensorBasis[1], -qSensorBasis[2], -qSensorBasis[3]];
    q0 = qMul(qUitBasis(nW, cW, cross(nW, cW)), inv);
  }

  // Stand integreren vanaf het adres. De volledige stand van de pols (qPols) wordt bijgehouden, maar de
  // club draait alleen mee met de draaiing om de vaste as van het swingvlak IN DE RUIMTE (nW).
  // - Alleen die draaiing: het omdraaien van de onderarm zou de denkbeeldige club anders alle kanten op laten zwaaien.
  // - In de ruimte en niet in sensor-assen: bij de doorzwaai rolt de onderarm om, en dan keert een vaste
  //   sensor-as om (de club leek dan terug te draaien in plaats van door te zwaaien).
  const nW = qRot(q0, nS);
  const q = new Array(n).fill(null);
  q[i0] = q0;
  let qPols = q0, hoekVlak = 0;
  for (let i = i0 + 1; i < n; i++) {
    const dt = (T[i] - T[i - 1]) / 1e6;
    const wVol = [(d.gx[i] - bias[0]) * RAD, (d.gy[i] - bias[1]) * RAD, (d.gz[i] - bias[2]) * RAD];
    // Oude swings zonder zwaartekracht: de stand in de ruimte is daar geschat, dus dan de sensor-as gebruiken.
    hoekVlak += (zwaartekracht ? dot(qRot(qPols, wVol), nW) : dot(wVol, nS)) * dt;
    const h = len(wVol) * dt;
    if (h > 1e-9) qPols = qNorm(qMul(qPols, qAsHoek(norm(wVol), h)));
    q[i] = qMul(qAsHoek(nW, hoekVlak), q0);
  }

  // clubbaan: schouder S vast, hefboom langs cS
  const L = ARM_M + CLUB_M;
  const c0 = qRot(q0, cS);
  const S = [-L * c0[0], 0.02 - L * c0[1], -L * c0[2]];  // clubhoofd begint bij de bal (0, 0.02, 0)
  const punten = [];
  for (let i = i0; i < n; i++) {
    const c = qRot(q[i], cS);
    punten.push({ i, t: (T[i] - T[iBegin]) / 1e6, hoofd: add(S, scale(c, L)), handen: add(S, scale(c, ARM_M)) });
  }

  // richting van het doel: de backswing gaat van het doel af
  const iVroeg = punten.find(p => p.t >= 0.3) || punten[punten.length - 1];
  const doel = iVroeg.hoofd[0] < punten[0].hoofd[0] ? 1 : -1;

  const zoek = i => punten.find(p => p.i >= i) || punten[punten.length - 1];
  // as van het swingvlak in de wereld (naar beneden gericht), voor het naast elkaar tekenen van back- en downswing
  let vlak = qRot(q0, nS);
  if (vlak[1] > 0) vlak = scale(vlak, -1);
  return { punten, schouder: S, zwaartekracht, doel, vlak, top: zoek(an.iTop), impact: zoek(an.iImpact), begin: zoek(iBegin) };
}
