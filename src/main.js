import { Chart, LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip } from 'chart.js';
import { createIcons, SunMoon } from 'lucide';
Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip);
createIcons({ icons: { SunMoon } });

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const time = t => new Date(t * 1000).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
const num = (v, unit = '') => v == null ? '—' : `${v.toFixed(1)}${unit}`;
const pct = v => v == null ? 'belum cukup data' : `${v.toFixed(2)}%`;
const size = b => { const i = Math.min(4, Math.max(0, Math.floor(Math.log2(b || 1) / 10))); return `${(b / 1024 ** i).toFixed(1)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`; };

const charts = {};
const color = () => getComputedStyle(document.documentElement).getPropertyValue('--fg').trim();
function draw(id, points, ...series) {
  const c = charts[id] ??= new Chart($(id), { type: 'line', data: { labels: [], datasets: series.map(() => ({ data: [] })) },
    options: { animation: false, maintainAspectRatio: false, elements: { point: { radius: 0, hitRadius: 8 }, line: { borderWidth: 1.5 } }, scales: { x: { display: false }, y: { display: false, beginAtZero: true } } } });
  c.data.labels = points.map(p => time(p.t));
  series.forEach(([key, label], i) => Object.assign(c.data.datasets[i], { label, data: points.map(p => p[key]), borderColor: color(), borderDash: i ? [4, 3] : [] }));
  c.update();
}

const METRICS = [['cpu', 'CPU'], ['ram', 'Memory'], ['disk', 'Disk'], ['net', 'Network']];
$('vps').innerHTML = METRICS.map(([k, n]) => `<article class="card"><h3>${n}</h3><div class="big" id="${k}V">—</div><p class="muted" id="${k}S"></p><div class="chart"><canvas id="${k}C" aria-label="Grafik ${n} 24 jam" role="img"></canvas></div></article>`).join('');

let built = false, last = null;
function render(d) {
  last = d;
  const snap = d.data, fresh = snap && d.now - snap.at < 180;
  const services = snap?.services ?? [], down = services.filter(s => !s.up).length;
  $('overall').textContent = !fresh ? 'Status tidak diketahui' : down === services.length ? 'Gangguan besar' : down ? 'Gangguan sebagian' : services.some(s => s.ms > 3000) ? 'Kinerja menurun' : 'Semua layanan beroperasi';
  $('updated').textContent = snap ? `${fresh ? 'Live' : 'Stale'}, diperiksa ${time(snap.at)}` : 'Collector belum mengirim data.';

  if (services.length && !built) {
    $('services').innerHTML = services.map(s => `<article class="card"><h3><span class="dot" id="${s.id}D"></span>${esc(s.name)}</h3><p class="muted break-all">${esc(s.url)}</p><div class="big" id="${s.id}V"></div><p class="muted" id="${s.id}S"></p><div class="chart"><canvas id="${s.id}C" role="img" aria-label="Response time 24 jam"></canvas></div></article>`).join('');
    built = true;
  }
  for (const s of services) {
    const h = snap.history.services[s.id] ?? {};
    $(`${s.id}D`).className = `dot ${!fresh ? '' : !s.up ? 'down' : s.ms > 3000 ? 'slow' : 'up'}`;
    $(`${s.id}V`).textContent = !fresh ? 'Stale' : s.ms == null ? 'Offline' : `${s.ms} ms`;
    $(`${s.id}S`).innerHTML = `${s.code ? `HTTP ${s.code}` : 'Tanpa respons'}, ${s.up ? 'online' : 'offline'}<br>Rata-rata ${h.avg ?? '—'} ms, tertinggi ${h.max ?? '—'} ms<br>Uptime 24 jam: ${pct(h.d1)}<br>7 hari: ${pct(h.d7)}<br>30 hari: ${pct(h.d30)}`;
    draw(`${s.id}C`, (h.series ?? []).map(([t, v]) => ({ t, v })), ['v', 'ms']);
  }

  const { state, sample: m } = d.vps;
  $('vpsState').textContent = { live: 'Live', stale: 'Stale', unavailable: 'Unavailable' }[state];
  const stats = snap?.history.vps.stats ?? {}, series = snap?.history.vps.series ?? [];
  for (const [k] of METRICS.slice(0, 3)) {
    $(`${k}V`).textContent = m ? num(k === 'cpu' ? m.cpu : m[k].pct, '%') : '—';
    const info = !m ? '' : k === 'cpu' ? `${m.cores} core, ` : `${size(m[k].used)} / ${size(m[k].total)}, `;
    $(`${k}S`).textContent = `${info}rata-rata ${num(stats[`${k}_avg`], '%')}, puncak ${num(stats[`${k}_max`], '%')}`;
    draw(`${k}C`, series, [k, '%']);
  }
  $('netV').textContent = m ? `${size(m.net.rx)}/s` : '—';
  $('netS').textContent = m ? `Unggah ${size(m.net.tx)}/s. Sejak boot: terima ${size(m.net.rxTotal)}, kirim ${size(m.net.txTotal)}` : '';
  draw('netC', series, ['rx', 'Unduh B/s'], ['tx', 'Unggah B/s']);
  const u = m?.uptime;
  $('detail').textContent = m ? `${m.os} ${m.arch}. Uptime ${Math.floor(u / 86400)} hari ${Math.floor(u % 86400 / 3600)} jam ${Math.floor(u % 3600 / 60)} menit. Diperbarui ${time(m.at)}.` : 'VPS Agent tidak dapat dihubungi.';

  $('maintenance').innerHTML = d.maintenance.map(x => `<article class="card mb-3"><h3>${d.now >= x.starts_at ? 'Sedang maintenance' : 'Maintenance terjadwal'}: ${esc(x.title)}</h3><p>${esc(x.description)}</p><p class="muted">${esc(x.services)}. ${time(x.starts_at)} sampai ${time(x.ends_at)}</p></article>`).join('');
  $('incidents').innerHTML = d.incidents.map(i => `<article class="line py-3"><h3>${esc(i.title)} <span class="muted">${i.resolved_at ? 'Selesai' : 'Berlangsung'}</span></h3><p class="muted">${time(i.started_at)}${i.resolved_at ? ` sampai ${time(i.resolved_at)}` : ''}</p>${i.updates.map(u => `<p class="muted">${time(u.ts)}: ${esc(u.message)}</p>`).join('')}</article>`).join('') || '<p class="muted">Belum ada gangguan tercatat.</p>';
}

let timer, fails = 0, busy = false;
async function poll() {
  if (busy || document.hidden) return;
  busy = true; clearTimeout(timer);
  try {
    const r = await fetch('/api/dashboard', { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error();
    render(await r.json()); fails = 0;
  } catch {
    fails++;
    $('updated').textContent = `Gagal memuat data${last ? ', angka di bawah sudah Stale' : ''}. Mencoba lagi.`;
    $('vpsState').textContent = last ? 'Stale' : 'Unavailable';
    if (!last) $('overall').textContent = 'Status tidak tersedia';
  }
  busy = false;
  timer = setTimeout(poll, Math.min(15000 * 2 ** fails, 120000));
}
document.addEventListener('visibilitychange', () => document.hidden ? clearTimeout(timer) : poll());
$('theme').onclick = () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch {}
  if (last) render(last);
};
poll();
