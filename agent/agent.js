import http from 'node:http';
import os from 'node:os';
import { readFileSync, statfsSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';

const TOKEN = process.env.AGENT_TOKEN ?? '';
if (TOKEN.length < 32) throw new Error('AGENT_TOKEN minimal 32 karakter');
const expected = Buffer.from(`Bearer ${TOKEN}`);
const read = f => readFileSync(f, 'utf8');

const iface = () => read('/proc/net/route').split('\n').map(l => l.split('\t')).find(c => c[1] === '00000000')?.[0];
function counters() {
  const cpu = os.cpus().reduce((a, { times: t }) => ({ idle: a.idle + t.idle, total: a.total + t.user + t.nice + t.sys + t.idle + t.irq }), { idle: 0, total: 0 });
  const name = iface();
  const line = read('/proc/net/dev').split('\n').find(l => l.trim().startsWith(`${name}:`));
  const n = line.split(':')[1].trim().split(/\s+/).map(Number);
  return { cpu, rxTotal: n[0], txTotal: n[8], t: Date.now() };
}

let prev = counters(), rates = null;
setInterval(() => {
  const c = counters(), s = (c.t - prev.t) / 1000;
  rates = {
    cpu: 100 * (1 - (c.cpu.idle - prev.cpu.idle) / (c.cpu.total - prev.cpu.total)),
    net: { rx: Math.max(0, c.rxTotal - prev.rxTotal) / s, tx: Math.max(0, c.txTotal - prev.txTotal) / s, rxTotal: c.rxTotal, txTotal: c.txTotal },
  };
  prev = c;
}, 5000);

function metrics() {
  const mem = Object.fromEntries(read('/proc/meminfo').split('\n').filter(Boolean).map(l => [l.split(':')[0], parseInt(l.split(':')[1]) * 1024]));
  const used = mem.MemTotal - mem.MemAvailable;
  const d = statfsSync('/'), dUsed = (d.blocks - d.bfree) * d.bsize;
  return {
    ...rates,
    cores: os.cpus().length,
    ram: { used, total: mem.MemTotal, pct: 100 * used / mem.MemTotal },
    disk: { used: dUsed, total: d.blocks * d.bsize, pct: 100 * dUsed / (dUsed + d.bavail * d.bsize) },
    uptime: os.uptime(),
    os: read('/etc/os-release').match(/PRETTY_NAME="(.*)"/)?.[1] ?? os.type(),
    arch: os.machine(),
  };
}

http.createServer((req, res) => {
  const got = Buffer.from(req.headers.authorization ?? '');
  const ok = got.length === expected.length && timingSafeEqual(got, expected);
  const status = !ok ? 401 : req.url !== '/metrics' ? 404 : !rates ? 503 : 200;
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(status === 200 ? JSON.stringify(metrics()) : '{}');
}).listen(9911, '127.0.0.1');
