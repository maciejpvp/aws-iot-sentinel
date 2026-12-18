'use strict';
const $ = (id) => document.getElementById(id);
const paths = {
  map: 'M3 5l6-3 6 3 6-3v17l-6 3-6-3-6 3z M9 2v17 M15 5v17',
  phone: 'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2z M11 18h2',
  graph: 'M2 17l7-7 5 5 8-10 M15 5h7v7',
  info: 'M12 11v5m0-9v.5 M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  route:
    'M7 5h10a3.5 3.5 0 1 1 0 7H7a3.5 3.5 0 1 0 0 7h10 M7 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M22 19a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  plus: 'M4 12h16M12 4v16',
  minus: 'M4 12h16',
  target: 'M5 12a7 7 0 1 1 14 0 7 7 0 1 1-14 0 M2 12h5m10 0h5M12 2v5m0 10v5',
  play: 'M7 4v16l13-8z',
  pause: 'M7 5h3v14H7zM14 5h3v14h-3z',
  close: 'M5 5l14 14M19 5L5 19',
  arrow: 'M9 6l6 6-6 6',
  back: 'M15 6l-6 6 6 6',
  home: 'M3 10l9-8 9 8v11h-7v-7h-4v7H3z',
  work: 'M4 21V3h12v18M16 9h5v12H2 M8 8h4M8 12h4M8 16h4',
};
const icon = (id, size = 17) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${['play', 'pause'].includes(id) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[id]}"/></svg>`;
document.querySelectorAll('i[data-icon]').forEach((i) => (i.innerHTML = icon(i.dataset.icon)));
const files = JSON.parse($('data').textContent);
$('data').remove();
const manifest = files['manifest.json'],
  day = manifest.days.at(-1),
  city = files[day.city];
const { start_ms: start, end_ms: end } = city,
  hour = 3600000;
const population = files[manifest.population],
  forecasts = files[manifest.predictions];
const phones = day.phones.map((ref) => {
  const profile = files[ref.profile],
    events = files[ref.events];
  const points = ref.gps_hours
    .flatMap((h) => files[h.path].points)
    .filter((p) => p.available_ms <= day.as_of_ms);
  events.trips.sort((a, b) => a.start_ms - b.start_ms);
  return { id: ref.phone_id, profile, events, points, evidence: files[profile.evidence_path].items };
});
const mint = '#5de7c6',
  gold = '#ffc16c',
  violet = '#b8a6ff',
  blue = '#74baff';
const esc = (x) =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const number = (n, d = 0) =>
  n == null ? '—' : Number(n).toLocaleString('pl-PL', { maximumFractionDigits: d });
const pct = (x) => (x == null ? '—' : number(x * 100, 1) + '%');
const dateFmt = (opts) => new Intl.DateTimeFormat('pl-PL', { timeZone: manifest.timezone, ...opts });
const timeFmt = dateFmt({ hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const time = (t, seconds = false) => (t == null ? '—' : timeFmt.format(t).slice(0, seconds ? 8 : 5));
const date = (t) => dateFmt({ day: 'numeric', month: 'short', year: 'numeric' }).format(t);
const totals = (rows, key) => rows.reduce((n, r) => n + (r[key] ?? 0), 0);
const sorted = (rows, key) =>
  rows.slice().sort((a, b) => b[key] - a[key] || a.cell_id.localeCompare(b.cell_id));
const hours = Array.from({ length: (end - start) / hour }, (_, i) => start + i * hour);
const activity = hours.map((t) => population.hours.filter((r) => r.hour_ms === t));
let now = start + 8 * hour + 18 * 60000,
  tab = 'map',
  mode = 'traces',
  cell = null,
  review = null,
  truth = null,
  showTruth = false;
let phone = phones.find((p) => p.id === 'p017') || phones[0];
function slot() {
  return Math.floor((now - start) / hour);
}
function readings() {
  return activity[slot()];
}
function predictions() {
  return forecasts.activity.filter((r) => r.hour_ms === hours[slot()]);
}
const range = () => time(hours[slot()]) + ' – ' + time(hours[slot()] + hour);
const isToday = (t) => t >= start && t < end;
const lastPoint = (p, ms = now) => p.points.findLast((q) => q.measured_ms <= ms);
const coords = (p) => [p.lon_deg, p.lat_deg];
const placeName = (p, id) =>
  !id
    ? 'otwarta wizyta'
    : id === p.home?.place_id && p.home.status === 'stable'
      ? 'Dom'
      : id === p.work?.place_id && p.work.status === 'stable'
        ? 'Praca'
        : id;
function placeLabel(profile, id) {
  const name = placeName(profile, id);
  return !id || name === id ? name : name + ' · ' + id;
}
const map = $('map'),
  base = $('base').getContext('2d'),
  ctx = $('layer').getContext('2d');
const landmarks = [
  ['Chelsea', -74.0013, 40.7461],
  ['Hell’s Kitchen', -73.9939, 40.7635],
  ['Midtown', -73.981, 40.755],
  ['Hudson Yards', -74.0024, 40.7548],
  ['Flatiron', -73.9895, 40.7396],
  ['Gramercy', -73.9823, 40.736],
  ['Kips Bay', -73.9784, 40.7412],
  ['Murray Hill', -73.9759, 40.748],
  ['Greenwich Village', -73.9997, 40.7315],
  ['East Village', -73.9843, 40.7268],
  ['Upper East Side', -73.9608, 40.7695],
  ['Long Island City', -73.949, 40.7479],
  ['Turtle Bay', -73.968, 40.755],
  ['West Village', -74.0058, 40.7351],
  ['Central Park', -73.974, 40.7732],
  ['Times Square', -73.9851, 40.7581],
  ['Grand Central', -73.9772, 40.7527],
  ['Bryant Park', -73.9836, 40.7536],
  ['Penn Station', -73.9935, 40.7506],
  ['Union Square', -73.9904, 40.7359],
  ['NoMad', -73.9879, 40.746],
  ['SoHo', -74.001, 40.723],
  ['Garment District', -73.99, 40.7539],
  ['Columbus Circle', -73.982, 40.7681],
];
const meters = ([lon, lat]) => [(lon + 73.99) * 84460, (40.75 - lat) * 111050];
function district(key) {
  const [x, y] = meters(city.cells[key]);
  let name = '',
    dist = Infinity;
  for (const [label, lon, lat] of landmarks) {
    const [a, b] = meters([lon, lat]),
      d = Math.hypot(a - x, b - y);
    if (d < dist) {
      dist = d;
      name = label;
    }
  }
  return name;
}
let W,
  H,
  dpr,
  z = 1,
  cx = 210,
  cy = 65;
const scale = () => Math.min(W / 5560, H / 5370) * z;
const screen = ([x, y]) => [W / 2 + (x - cx) * scale(), H / 2 + (y - cy) * scale()];
const project = (ll) => screen(meters(ll));
const streets = [],
  geo = {};
for (const feature of files[manifest.basemap].features) {
  const { kind, name } = feature.properties;
  const poly = feature.geometry.type === 'Polygon';
  const path = (geo[kind] ??= new Path2D());
  for (const points of poly ? feature.geometry.coordinates : [feature.geometry.coordinates]) {
    const line = points.map(meters);
    path.moveTo(...line[0]);
    for (let i = 1; i < line.length; i++) path.lineTo(...line[i]);
    if (poly) path.closePath();
    else if (name) streets.push({ name, line });
  }
}
function drawBase() {
  const s = scale();
  base.setTransform(dpr, 0, 0, dpr, 0, 0);
  base.fillStyle = '#142332';
  base.fillRect(0, 0, W, H);
  base.save();
  base.translate(W / 2 - cx * s, H / 2 - cy * s);
  base.scale(s, s);
  for (const [kind, color] of [
    ['water', '#091723'],
    ['park', '#173638'],
    ['block', '#1b2c3c'],
  ]) {
    base.fillStyle = color;
    base.fill(geo[kind]);
  }
  for (const [kind, color, width] of [
    ['street', '#283c4e', 0.85],
    ['main', '#354c60', 1.2],
  ]) {
    base.strokeStyle = color;
    base.lineWidth = (width / s) * Math.min(3, Math.max(1, z ** 0.47));
    base.stroke(geo[kind]);
  }
  base.restore();
  const used = [];
  function label(text, x, y, size, angle, color, spacing = 1.5) {
    if (x < 0 || x > W || y < 0 || y > H) return;
    base.save();
    base.translate(x, y);
    base.rotate(angle);
    base.font = `550 ${size}px -apple-system, system-ui, sans-serif`;
    base.textBaseline = 'middle';
    base.textAlign = 'center';
    base.letterSpacing = spacing + 'px';
    base.lineWidth = 3;
    base.strokeStyle = '#122130cc';
    base.strokeText(text, 0, 0);
    base.fillStyle = color;
    base.fillText(text, 0, 0);
    base.restore();
  }
  for (const [name, lon, lat] of landmarks.slice(0, 15)) {
    const [x, y] = project([lon, lat]);
    if (used.some(([a, b]) => Math.abs(a - x) < 115 && Math.abs(b - y) < 40)) continue;
    if (x > -10 && x < W + 10 && y > -10 && y < H + 10) used.push([x, y]);
    label(name.toUpperCase(), x, y, Math.min(14, 10 + z), 0, '#96acbb', 1.8);
  }
  label('HUDSON RIVER', ...project([-74.014, 40.749]), 11, -1.13, '#5d819b', 3);
  label('EAST RIVER', ...project([-73.9639, 40.743]), 11, -1.08, '#5d819b', 3);
  if (z > 1.55) {
    const names = new Set();
    for (const { name, line } of streets) {
      if (names.has(name)) continue;
      const [x, y] = screen(line[0]),
        [a, b] = screen(line.at(-1));
      if (
        x < 20 ||
        y < 15 ||
        x > W - 25 ||
        y > H - 25 ||
        Math.hypot(x - a, y - b) < 30 ||
        used.some(([u, v]) => Math.hypot(x - u, y - v) < 90)
      )
        continue;
      names.add(name);
      used.push([x, y]);
      let angle = Math.atan2(b - y, a - x);
      if (Math.abs(angle) > Math.PI / 2) angle += Math.PI;
      label(name, x, y, 10.5, angle, '#99afc2', 0.2);
    }
  }
  const unit = [1000, 500, 250, 100, 50, 25, 10, 5].find((n) => n * s <= 108) || 5;
  $('scale').textContent = unit + ' m';
  $('scale').style.width = unit * s + 'px';
}
function resize() {
  W = map.clientWidth;
  H = map.clientHeight;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  for (const c of [base, ctx]) {
    c.canvas.width = W * dpr;
    c.canvas.height = H * dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  drawBase();
  draw();
}
function view(ll = null, zoom = 1) {
  [cx, cy] = ll ? meters(ll) : [210, 65];
  z = zoom;
  drawBase();
  draw();
}
function zoom(f, x = W / 2, y = H / 2) {
  const old = scale();
  z = Math.max(0.82, Math.min(110, z * f));
  cx += (x - W / 2) * (1 / old - 1 / scale());
  cy += (y - H / 2) * (1 / old - 1 / scale());
  drawBase();
  draw();
}
let hits = [];
function circle(x, y, r, fill, edge, width = 1) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}
function badge(text, x, y, color) {
  ctx.font = '600 12px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 18;
  ctx.fillStyle = '#0f1b28f5';
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 12, w, 24, 7);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fillText(text, x, y + 0.5);
}
function marker(p, selected) {
  const current = lastPoint(p);
  if (!current || now - current.measured_ms > 45000) return;
  const [x, y] = project(coords(current)),
    color = selected ? gold : mint;
  const recent = p.points.filter(
    (q) => q.measured_ms <= now && q.measured_ms >= now - (selected ? hour : 20 * 60000),
  );
  ctx.beginPath();
  recent.forEach((q, i) => {
    const loc = project(coords(q));
    if (!i || q.measured_ms - recent[i - 1].measured_ms > 45000) ctx.moveTo(...loc);
    else ctx.lineTo(...loc);
  });
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (!selected) {
    ctx.strokeStyle = '#4cf7d653';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  ctx.setLineDash(selected ? [5, 4] : [4, 3]);
  ctx.lineWidth = selected ? 2.4 : 1.55;
  ctx.strokeStyle = selected ? gold : '#72f9d9';
  ctx.stroke();
  ctx.setLineDash([]);
  circle(x, y, selected ? 17 : 12, color + '20', color + '55');
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  circle(x, y, selected ? 6.5 : 4.7, color, '#ecfff7', 1.25);
  ctx.shadowBlur = 0;
  if (selected) badge(p.id, x, y - 29, gold);
  hits.push({
    x,
    y,
    id: p.id,
    r: 15,
    label: p.id + '  ·  ' + time(current.measured_ms, true) + '\nGPS ±' + current.accuracy_m + ' m',
  });
}
function draw() {
  hits = [];
  ctx.clearRect(0, 0, W, H);
  if (mode !== 'traces') {
    const observed = mode === 'density';
    const color = observed ? mint : violet;
    const rows = observed ? readings() : predictions();
    const width = city.cell_size_m * scale();
    const key = observed ? 'device_minutes' : 'predicted_device_minutes';
    for (const row of rows) {
      const value = row[key],
        id = row.cell_id;
      if (value === 0 && cell !== id) continue;
      const [x, y] = project(city.cells[id]);
      const missing = value == null;
      ctx.fillStyle = missing ? '#9ea9b42b' : color;
      ctx.globalAlpha = missing ? 1 : Math.min(0.94, 0.15 + 0.77 * Math.sqrt(value / 125));
      ctx.fillRect(x - width / 2, y - width / 2, width - 1, width - 1);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = cell === id ? '#fff' : missing ? '#58667088' : color + '77';
      ctx.lineWidth = cell === id ? 2 : 0.7;
      ctx.strokeRect(x - width / 2, y - width / 2, width - 1, width - 1);
      if (width > 42 || cell === id) {
        ctx.font = 'bold 11px system-ui';
        ctx.textAlign = 'center';
        ctx.fillStyle = value > 60 ? '#0c1920' : 'white';
        ctx.fillText(number(value, 1), x, y + 3);
      }
      hits.push({
        x,
        y,
        id,
        r: width / 2,
        label:
          district(id) +
          ' · ' +
          id +
          '\n' +
          (missing ? 'Brak prognozy' : number(value, 1) + ' urządzeniominut'),
      });
    }
    return;
  }
  if (tab !== 'device') {
    for (const p of phones) marker(p, false);
    return;
  }
  const p = phone;
  const trace = review ? review.points : p.points;
  let prev;
  ctx.strokeStyle = '#ffc16cbb';
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 5]);
  ctx.beginPath();
  for (const q of trace) {
    const [x, y] = project(coords(q));
    if (!prev || q.measured_ms - prev > 45000) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
    prev = q.measured_ms;
  }
  ctx.stroke();
  ctx.setLineDash([]);
  if (showTruth) {
    for (const place of truth.places.filter((q) => q.phone_id === p.id)) {
      const [x, y] = project(coords(place));
      circle(x, y, 9, null, blue, 3);
      badge('truth', x, y + 29, blue);
    }
  }
  for (const v of p.profile.places) {
    const [x, y] = project(coords(v));
    circle(x, y, Math.max(7, 35 * scale()), mint + '1f', mint, 1.5);
    badge(placeLabel(p.profile, v.place_id), x, y + 26, mint);
  }
  if (review || z > 6) {
    const points = review ? trace : trace.filter((q) => Math.abs(now - q.measured_ms) <= 150000);
    for (const q of points) {
      const [x, y] = project(coords(q)),
        r = q.accuracy_m * scale();
      const active = q === review?.points[review.index];
      circle(x, y, r, active ? '#ffbf694f' : '#74baff22', active ? gold : blue + 'bb');
      circle(x, y, active ? 5 : 3, active ? gold : blue, 'white');
      hits.push({
        x,
        y,
        id: p.id,
        point: q,
        r: 9,
        label: time(q.measured_ms, true) + '\nGPS ±' + q.accuracy_m + ' m',
      });
    }
  }
  if (!review) marker(p, true);
}
function setMode(m) {
  mode = m;
  document
    .querySelectorAll('[data-mode]')
    .forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === m));
  const dot = (color, txt) => `<span><b class="dot" style="background:${color}"></b>${txt}</span>`;
  $('legend').innerHTML =
    mode === 'traces'
      ? tab === 'device'
        ? dot(gold, 'Ślad') + dot(mint, 'Miejsce') + dot(blue, 'GPS ± dokładność')
        : dot(mint, 'Telefon') + '<span><b class="line"></b>Ostatnie 20 min</span>'
      : `<span>${mode === 'density' ? 'Pomiar' : 'Prognoza'} · 250 m</span><span>0 <b style="width:60px;height:7px;background:linear-gradient(90deg,#2c3b4a,${mode === 'density' ? mint : violet})"></b> 125+ min</span>`;
  $('tip').hidden = true;
}
function toggleTab(t) {
  stop();
  tab = t;
  review = null;
  cell = null;
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === t));
  setMode(t === 'forecast' ? 'forecast' : 'traces');
  document.querySelector('aside').scrollTop = 0;
  view();
  renderPanel();
}
function selectPhone(id) {
  phone = phones.find((p) => p.id === id) || phone;
  toggleTab('device');
}
function hit(x, y) {
  return hits
    .filter((h) => Math.max(Math.abs(h.x - x), Math.abs(h.y - y)) <= h.r)
    .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
}
function selectCell(id) {
  cell = id;
  if (mode === 'traces') setMode('density');
  view(city.cells[id], 3.7);
  renderPanel();
  document.querySelector('aside').scrollTop = 0;
}
const layer = $('layer');
let drag;
layer.onpointerdown = (e) => {
  layer.setPointerCapture(e.pointerId);
  drag = { x: e.offsetX, y: e.offsetY, cx, cy, moved: false };
  $('tip').hidden = true;
};
layer.onpointermove = (e) => {
  const x = e.offsetX,
    y = e.offsetY;
  if (drag) {
    if (Math.abs(x - drag.x) + Math.abs(y - drag.y) < 4 && !drag.moved) return;
    drag.moved = true;
    cx = drag.cx - (x - drag.x) / scale();
    cy = drag.cy - (y - drag.y) / scale();
    layer.style.cursor = 'grabbing';
    drawBase();
    draw();
    return;
  }
  const h = hit(x, y),
    tip = $('tip');
  layer.style.cursor = h ? 'pointer' : 'grab';
  tip.hidden = !h;
  if (h) {
    tip.textContent = h.label;
    tip.style.left = Math.max(5, Math.min(x + 15, W - tip.offsetWidth - 5)) + 'px';
    tip.style.top = Math.max(5, y - tip.offsetHeight - 10) + 'px';
  }
};
layer.onpointerleave = () => {
  $('tip').hidden = true;
};
layer.onpointercancel = () => {
  drag = null;
};
layer.onpointerup = (e) => {
  const click = drag && !drag.moved;
  drag = null;
  layer.style.cursor = 'grab';
  if (!click) return;
  const h = hit(e.offsetX, e.offsetY);
  if (!h) return;
  if (mode !== 'traces') {
    selectCell(h.id);
    return;
  }
  if (review && h.point) {
    selectSample(review.points.indexOf(h.point));
    return;
  }
  selectPhone(h.id);
};
layer.onwheel = (e) => {
  e.preventDefault();
  zoom(e.deltaY < 0 ? 1.28 : 1 / 1.28, e.offsetX, e.offsetY);
};
layer.onkeydown = (e) => {
  const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
  if (delta) {
    e.preventDefault();
    cx += (delta[0] * 70) / scale();
    cy += (delta[1] * 70) / scale();
    drawBase();
    draw();
  }
  if (e.key === '+' || e.key === '=') zoom(1.5);
  if (e.key === '-') zoom(1 / 1.5);
};
$('plus').onclick = () => zoom(1.65);
$('minus').onclick = () => zoom(1 / 1.65);
$('reset').onclick = () => {
  cell = null;
  view();
  renderPanel();
};
document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => toggleTab(b.dataset.tab)));
document.querySelectorAll('[data-mode]').forEach(
  (b) =>
    (b.onclick = () => {
      const next = b.dataset.mode;
      if (next === 'forecast') toggleTab('forecast');
      else {
        toggleTab('map');
        setMode(next);
        draw();
      }
    }),
);

const group = (html) => `<section class="group">${html}</section>`;
const heading = (label, extra = '') => `<div class="between"><h2>${label}</h2>${extra}</div>`;
const period = () => `<span class="pill">${range()}</span>`;
const stat = (key, value) => `<div class="stat"><span>${key}</span><b>${value}</b></div>`;
const action = (text, cmd, primary = true) =>
  `<button class="${primary ? 'action' : 'secondary'}" data-act="${cmd}">${text}${icon('arrow', 14)}</button>`;
const bar = (v, color = mint) =>
  `<span class="track"><span style="width:${Math.max(0, Math.min(100, v * 100))}%;background:${color}"></span></span>`;
const kpi = (title, val, subtitle, cl = '') =>
  `<div><small>${title}</small><strong class="${cl}">${val}</strong><small>${subtitle}</small></div>`;
const row = (a, b, c, cmd, ico = '') =>
  `<button class="row" data-act="${cmd}">${ico ? `<span class="iconbox">${icon(ico)}</span>` : ''}<span class="stretch">${a}<small>${b}</small></span><b>${c}</b>${icon('arrow', 14)}</button>`;
const delta = (x, y) =>
  !y
    ? 'Brak porównania'
    : x === y
      ? 'Bez zmian od wczoraj'
      : `<span class="${x > y ? 'accent' : 'gold'}">${x > y ? '↗' : '↘'} ${pct(Math.abs(x - y) / y)}</span> od wczoraj`;
function cellPanel() {
  const [lon, lat] = city.cells[cell];
  const actual = readings().find((r) => r.cell_id === cell);
  const pred = predictions().find((r) => r.cell_id === cell);
  const [x, y] = meters([lon, lat]);
  const nearby = phones.filter((p) =>
    p.points.some((q) => {
      if (q.measured_ms < hours[slot()] || q.measured_ms >= hours[slot()] + hour) return false;
      const [a, b] = meters(coords(q));
      return Math.abs(a - x) < 125 && Math.abs(b - y) < 125;
    }),
  );
  return (
    group(`<div class="between"><h1>${district(cell)}</h1><button data-act="clear" aria-label="Wróć">${icon('close')}</button></div>
 <small>Komórka ${esc(cell)} · ${range()}</small>
 ${stat('Urządzeniominuty', number(actual?.device_minutes ?? 0))}
 ${stat('Prognoza', number(pred?.predicted_device_minutes, 1))}
 ${stat('Unikalne telefony', number(actual?.unique_phones ?? 0))}`) +
    group(
      heading('Pomiary w okolicy') +
        '<p>Telefony z próbką GPS w tym obszarze w wybranej godzinie. Agregat liczy jeden pomiar na minutę.</p><div class="rows">' +
        nearby
          .map((p) => row(esc(p.id), 'Profil i trasa', '', 'device:' + phones.indexOf(p), 'phone'))
          .join('') +
        (!nearby.length ? '<p>Brak próbek GPS.</p>' : '') +
        '</div>',
    )
  );
}
function ranking(projected = false) {
  const key = projected ? 'predicted_device_minutes' : 'device_minutes';
  const list = sorted(
    (projected ? predictions() : readings()).filter((r) => r[key] > 0),
    key,
  ).slice(0, 5);
  return group(
    heading(projected ? 'Prognoza w strefach' : 'Najaktywniejsze strefy', '<small>urz. min</small>') +
      `<div class="rows">${list.map((r, i) => `<button class="row" data-act="cell:${esc(r.cell_id)}"><span class="rank">0${i + 1}</span><span class="stretch">${district(r.cell_id)} ${bar(r[key] / list[0][key], projected ? violet : mint)}</span><b>${number(r[key], 1)}</b>${icon('arrow', 14)}</button>`).join('') || '<p>Za mało obserwacji w tym oknie.</p>'}</div>`,
  );
}
function overview() {
  const current = readings(),
    prev = population.hours.filter((r) => r.hour_ms === hours[slot()] - 24 * hour);
  const duration = totals(current, 'device_minutes'),
    n = current[0]?.observed_phones_in_area;
  const trips = totals(
    population.flows.filter((r) => r.hour_ms === hours[slot()]),
    'trips',
  );
  const pred = predictions().filter((r) => r.status === 'ok');
  const forecast = totals(pred, 'predicted_device_minutes');
  return (
    group(`<div class="between"><h1>Aktywność</h1>${period()}</div>
 <div class="kpis">${kpi('Telefony', number(n), `z ${phones.length} urządzeń`, 'accent')}${kpi('Urządzeniominuty', number(duration), delta(duration, totals(prev, 'device_minutes')))}</div>
 <div class="flex" style="margin-top:19px">${icon('grid', 15)}<span class="muted">Aktywne komórki</span><b>${current.length}</b><span style="flex:1"></span>${icon('route', 15)}<span class="muted">Przejazdy</span><b>${trips}</b></div>`) +
    ranking() +
    group(
      heading(`<span class="flex violet">${icon('graph')} Prognoza</span>`, period()) +
        stat('Przewidywane urz. min', pred.length ? number(forecast, 1) : 'Brak danych') +
        stat(
          'Pomiar w tych samych strefach',
          number(
            totals(
              current.filter((o) => pred.some((f) => f.cell_id === o.cell_id)),
              'device_minutes',
            ),
          ),
        ) +
        action('Porównaj z pomiarem', 'forecast', false),
    )
  );
}
function forecastsPanel() {
  const metrics = forecasts.metrics.find((r) => r.model === 'transitions-v1'),
    base = forecasts.metrics.find((r) => r.model === 'baseline');
  const rows = predictions(),
    valid = rows.filter((r) => r.status === 'ok');
  return (
    group(`<div class="between"><h1>Prognozy</h1>${period()}</div>
 <div class="kpis">${kpi('Prognoza', valid.length ? number(totals(valid, 'predicted_device_minutes')) : '—', 'urz. min', 'violet')}${kpi(
   'Pomiar',
   number(
     totals(
       readings().filter((o) => valid.some((f) => o.cell_id === f.cell_id)),
       'device_minutes',
     ),
   ),
   'urz. min',
   'accent',
 )}</div>
 <p>${valid.length} z ${rows.length} stref ma co najmniej trzy porównywalne godziny. Prognoza to mediana dla tego dnia tygodnia.</p>`) +
    ranking(true) +
    group(
      heading('Ocena modeli', '<span class="pill">7 dni</span>') +
        stat('Błąd MAE · mediana', number(metrics.mae, 2) + ' min') +
        stat('Błąd MAE · poprzedni tydzień', number(metrics.baseline_mae, 2) + ' min') +
        `<div class="sub">Następne miejsce</div>${stat('Trafność top 1 / top 3', pct(metrics.top1) + ' / ' + pct(metrics.top3))}
 ${stat('Najczęstszy cel · top 1', pct(base.top1))}${stat('Odpowiedzi modelu', number(metrics.answers) + ' / ' + number(metrics.cases))}
 <p>Próba syntetyczna. Weryfikacja względem kolejnej wykrytej wizyty.</p>`,
    )
  );
}
function proofPanel() {
  const q = review.points[review.index];
  return group(`<div class="between"><h1>Dowód GPS</h1><button data-act="back" aria-label="Wróć do profilu">${icon('close')}</button></div>
 <p>${esc(phone.id)} · ${esc(review.source_id)}</p>
 ${stat('Początek wyjścia', time(review.end_ms, true))}
 ${stat('Potwierdzenie', time(review.review_end_ms - 1, true))}
 <div class="sub">Próbka ${review.index + 1} z ${review.points.length}</div>
 <div class="between"><button class="pill" data-act="prev" aria-label="Poprzedni pomiar" ${review.index === 0 ? 'disabled' : ''}>${icon('back')}</button><h1 class="gold">${time(q.measured_ms, true)}</h1><button class="pill" data-act="next" aria-label="Następny pomiar" ${review.index === review.points.length - 1 ? 'disabled' : ''}>${icon('arrow')}</button></div>
 ${stat('Szerokość', q.lat_deg.toFixed(6) + '°')}${stat('Długość', q.lon_deg.toFixed(6) + '°')}${stat('Promień dokładności', '±' + number(q.accuracy_m, 1) + ' m')}${stat('Dostępny od', time(q.available_ms, true))}
 <p>Klucz pomiaru w Raw</p><code>${esc(manifest.run_id)} / ${esc(phone.id)} / ${esc(q.measured_ms)}</code>
 ${action('Wróć do profilu', 'back')}`);
}
function devicePanel() {
  if (review) return proofPanel();
  const { profile: p, events: e, id } = phone;
  const current = lastPoint(phone);
  const rhythm = p.rhythm.find((r) => !r.weekend);
  const pairs = sorted(
    e.pairs.filter((a) => a.together_s > 0).map((a) => ({ ...a, cell_id: a.phone_a + a.phone_b })),
    'together_s',
  );
  const minute = (n) => time(start + ((rhythm.anchor_min + n) % 1440) * 60000);
  const claims = [
    ['home', 'Dom'],
    ['work', 'Praca'],
  ]
    .map(([key, title]) => {
      const c = p[key];
      const place = p.places.findIndex((a) => a.place_id === c?.place_id);
      if (place < 0) return stat(title, 'Brak rozstrzygnięcia');
      return row(
        title + ' · ' + esc(c.place_id),
        (c.status === 'stable' ? 'Stabilny wynik' : 'Niepewny wynik') +
          ' · ' +
          number(c.eligible_days) +
          ' dni',
        number(c.score, 2),
        'place:' + place,
        key,
      );
    })
    .join('');
  const today = e.trips.filter((t) => isToday(t.start_ms));
  const times = p.predictions.filter((r) => r.decision_ms <= now).map((r) => r.decision_ms);
  const last = Math.max(...times);
  const targets = p.predictions
    .filter((r) => r.decision_ms === last && r.rank > 0)
    .sort((a, b) => a.rank - b.rank);
  const episodes = e.encounters.filter((a) => a.kind === 'moving');
  return (
    group(`<div class="between"><h1>Urządzenie</h1><select id="device" aria-label="Telefon">${phones.map((a, i) => `<option value="${i}" ${a === phone ? 'selected' : ''}>${esc(a.id)}</option>`).join('')}</select></div>
 <div id="gpsRead">${gpsText(current)}</div>
 ${truth ? '<label><input id="compare" type="checkbox" ' + (showTruth ? 'checked' : '') + '> Porównaj z truth</label>' : ''}`) +
    group(
      heading('Hipotezy miejsc', '<small>Ocena 0–1</small>') +
        `<div class="rows">${claims}</div>${rhythm ? stat('Typowe wyjście · dni robocze', minute(rhythm.p10_min) + '–' + minute(rhythm.p90_min)) : ''}<p>Ocena opisuje powtarzalność postojów telefonu. Nie potwierdza miejsca zamieszkania ani zatrudnienia.</p>`,
    ) +
    group(
      heading('Przejazdy i dowody') +
        `<div class="rows">${
          today
            .map((t) => {
              const i = phone.evidence.findIndex((v) => v.source_id === t.from_visit_id);
              return row(
                esc(placeName(p, t.origin)) + ' → ' + esc(placeName(p, t.destination)),
                time(t.start_ms) + ' – ' + time(t.end_ms) + ' · ' + number(t.distance_m / 1000, 1) + ' km',
                i < 0 ? 'Trasa' : 'GPS',
                i < 0 ? 'time:' + t.start_ms : 'proof:' + i,
                'route',
              );
            })
            .join('') || '<p>Brak przejazdów.</p>'
        }</div>`,
    ) +
    group(
      heading('Następne miejsce', targets.length ? `<small>Decyzja ${time(last)}</small>` : '') +
        (targets.length
          ? targets
              .map((t) => stat(esc(placeLabel(p, t.candidate_id)), pct(t.share)) + bar(t.share, violet))
              .join('') + `<p>Udział w ${number(targets[0].sample_count)} historycznych przejściach.</p>`
          : '<p>Brak rankingu dla tej chwili.</p>'),
    ) +
    group(
      heading('Współobecność') +
        `<div class="rows">${
          pairs
            .slice(0, 4)
            .map((pair) => {
              const other = pair.phone_a === id ? pair.phone_b : pair.phone_a;
              return row(
                esc(other),
                number(pair.episodes) + ' epizodów · ' + number(pair.moving_s / 60) + ' min w ruchu',
                number(pair.together_s / 60) + ' min',
                'device:' + phones.findIndex((p) => p.id === other),
                'phone',
              );
            })
            .join('') || '<p>Brak wspólnych epizodów.</p>'
        }</div>
 ${episodes
   .slice(0, 3)
   .map((a) =>
     action('Wspólny ruch · ' + time(a.start_ms) + ' – ' + time(a.end_ms), 'time:' + a.start_ms, false),
   )
   .join('')}
 <p>Bliskość urządzeń nie dowodzi relacji między ludźmi.</p>`,
    )
  );
}
function gpsText(q) {
  return q && now - q.measured_ms <= 45000
    ? stat('Ostatni pomiar', time(q.measured_ms, true) + ' · ±' + number(q.accuracy_m, 1) + ' m')
    : stat('Ostatni pomiar', 'Luka GPS');
}
function renderPanel() {
  $('panel').innerHTML = cell
    ? cellPanel()
    : tab === 'device'
      ? devicePanel()
      : tab === 'forecast'
        ? forecastsPanel()
        : overview();
}

function selectSample(i) {
  if (!review?.points[i]) return;
  review.index = i;
  now = review.points[i].measured_ms;
  view(coords(review.points[i]), 32);
  updateClock();
  renderPanel();
}
$('panel').onfocusin = (e) => {
  if (e.target.id === 'device') stop();
};
$('panel').onchange = (e) => {
  if (e.target.id === 'device') selectPhone(phones[e.target.value].id);
  if (e.target.id === 'compare') {
    showTruth = e.target.checked;
    draw();
  }
};
$('panel').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const [cmd, ...args] = b.dataset.act.split(':'),
    n = Number(args[0]);
  switch (cmd) {
    case 'clear':
    case 'back':
      toggleTab(tab);
      break;
    case 'forecast':
      toggleTab('forecast');
      break;
    case 'cell':
      selectCell(args.join(':'));
      break;
    case 'device':
      selectPhone(phones[n].id);
      break;
    case 'place':
      view(coords(phone.profile.places[n]), 6);
      break;
    case 'time': {
      stop();
      seek(n);
      const point = lastPoint(phone);
      if (point) view(coords(point), 3);
      break;
    }
    case 'proof': {
      stop();
      const item = phone.evidence[n];
      const points = phone.points.filter(
        (q) => q.measured_ms >= item.review_start_ms && q.measured_ms < item.review_end_ms,
      );
      if (!points.length) {
        b.textContent = 'Brak próbek';
        return;
      }
      review = { ...item, points };
      selectSample(
        Math.max(
          0,
          points.findIndex((q) => q.measured_ms >= item.end_ms),
        ),
      );
      document.querySelector('aside').scrollTop = 0;
      break;
    }
    case 'prev':
      selectSample(review.index - 1);
      break;
    case 'next':
      selectSample(review.index + 1);
      break;
  }
};
$('date').textContent = date(start);
$('zone').textContent =
  'Nowy Jork · ' +
  new Intl.DateTimeFormat('en-US', { timeZone: manifest.timezone, timeZoneName: 'short' })
    .formatToParts(start)
    .find((t) => t.type === 'timeZoneName').value;
const seekBar = $('seek');
seekBar.max = (end - start) / 1000 - 15;
const bars = $('bars'),
  maxCells = Math.max(1, ...activity.map((a) => a.length));
bars.setAttribute('viewBox', `0 0 ${hours.length * 30} 44`);
bars.innerHTML = activity
  .map((rows, i) => {
    const height = (rows.length * 39) / maxCells;
    return `<rect x="${i * 30 + 1}" y="${44 - height}" width="27" height="${height}" rx="2"/>`;
  })
  .join('');
$('ticks').innerHTML = Array.from(
  { length: 9 },
  (_, i) => `<span>${i === 8 ? '24:00' : time(start + (i * (end - start)) / 8)}</span>`,
).join('');
function updateClock() {
  $('clock').textContent = time(now, true);
  seekBar.value = (now - start) / 1000;
  seekBar.setAttribute('aria-valuetext', time(now, true));
  $('cursor').style.left = ((now - start) / (end - start)) * 100 + '%';
  $('slot').textContent = readings().length + ' komórek · ' + range();
  [...bars.children].forEach((el, i) =>
    el.setAttribute('fill', i === slot() ? mint : i < slot() ? '#35776f' : '#354758'),
  );
}
function seek(t) {
  const old = slot(),
    back = !!review;
  now = Math.max(start, Math.min(end - 15000, t));
  if (back) {
    review = null;
    view();
  }
  updateClock();
  draw();
  if (old !== slot() || back || tab === 'device') renderPanel();
}
let timer = 0,
  rate = 60;
function stop() {
  clearInterval(timer);
  timer = 0;
  $('play').innerHTML = icon('play', 22);
  $('play').setAttribute('aria-label', 'Odtwórz');
}
function play() {
  if (timer) {
    stop();
    return;
  }
  if (now >= end - 15000) seek(start);
  $('play').innerHTML = icon('pause', 21);
  $('play').setAttribute('aria-label', 'Wstrzymaj');
  timer = setInterval(() => {
    seek(now + rate * 250);
    if (now >= end - 15000) stop();
  }, 250);
}
$('play').onclick = play;
$('speed').onclick = () => {
  rate = rate === 60 ? 240 : rate === 240 ? 960 : 60;
  $('speed').textContent = rate + '×';
};
seekBar.oninput = () => {
  stop();
  seek(start + Number(seekBar.value) * 1000);
};
$('info').onclick = () => {
  $('details').innerHTML =
    stat('Wydanie', esc(manifest.run_id) + ' / ' + esc(manifest.release_id)) +
    stat('Reguły', esc(manifest.rules_version)) +
    stat('Pomiary Clean', number(manifest.clean_rows)) +
    stat('Historia', esc(manifest.from_local_date) + ' – ' + esc(day.local_date)) +
    stat('Odcięcie', date(day.as_of_ms) + ' · ' + time(day.as_of_ms)) +
    `<p>Odtwarzanie jednego dnia obserwacji w czasie lokalnym. Zestaw obejmuje syntetyczne telefony na ulicach Manhattanu. Nie reprezentuje populacji miasta.</p>
 <p>Urządzeniominuta oznacza telefon z wiarygodnym pomiarem w danej minucie. Strefa to komórka siatki 250 × 250 m. Nazwy wskazują orientacyjne położenie.</p>
 <p>Ślady łączą próbki oddalone o maksymalnie 45 sekund. Profile obejmują historię do zamknięcia dnia. Prognozy wykorzystują dane dostępne w momencie decyzji.</p>
 <p><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors · ODbL</a></p>`;
  $('about').showModal();
};
$('truth').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 1000000) throw Error();
    const obj = JSON.parse(await file.text());
    if (
      obj.run_id !== manifest.run_id ||
      obj.release_id !== manifest.release_id ||
      !Array.isArray(obj.places) ||
      !obj.places.length ||
      !obj.places.every(
        (a) =>
          phones.some((p) => p.id === a.phone_id) &&
          Number.isFinite(a.lat_deg) &&
          Number.isFinite(a.lon_deg) &&
          Math.abs(a.lat_deg) <= 90 &&
          Math.abs(a.lon_deg) <= 180,
      )
    )
      throw Error();
    truth = obj;
    showTruth = true;
    selectPhone(obj.places[0].phone_id);
    $('truthStatus').textContent = 'Wczytano miejsca ewaluatora.';
    $('about').close();
  } catch {
    $('truthStatus').textContent = 'Nieprawidłowy plik lub inne wydanie.';
  }
};
resize();
toggleTab('map');
updateClock();
new ResizeObserver(resize).observe(map);
