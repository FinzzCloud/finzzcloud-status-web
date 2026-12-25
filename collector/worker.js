const SERVICES = [
  { id: 'store', name: 'FinzzCloud Store', url: 'https://finzzcloud.my.id' },
  { id: 'jadibot', name: 'JadiBot', url: 'https://jadibot.finzzcloud.my.id' },
  { id: 'panel', name: 'Pterodactyl Panel', url: 'https://panel.finzzcloud.my.id' },
];

async function check(s) {
  const t = Date.now();
  try {
    const r = await fetch(s.url, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000), headers: { 'user-agent': 'FinzzStatus/1.0' } });
    await r.body?.cancel();
    return { ...s, up: r.status < 400 ? 1 : 0, code: r.status, ms: Date.now() - t };
  } catch {
    return { ...s, up: 0, code: null, ms: null };
  }
}

async function agent(env) {
  try {
    const r = await fetch(env.AGENT_URL, { headers: { authorization: `Bearer ${env.AGENT_TOKEN}` }, signal: AbortSignal.timeout(5000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

async function incident(db, s, now) {
  const { results } = await db.prepare('SELECT up FROM checks WHERE service=? ORDER BY ts DESC LIMIT 3').bind(s.id).all();
  const open = await db.prepare('SELECT id FROM incidents WHERE service=? AND resolved_at IS NULL').bind(s.id).first();
  const note = (id, msg) => db.prepare('INSERT INTO incident_updates(incident_id,ts,message) VALUES(?,?,?)').bind(id, now, msg).run();
  if (!open && results.length === 3 && results.every(r => !r.up)) {
    const x = await db.prepare('INSERT INTO incidents(service,title,started_at) VALUES(?,?,?)').bind(s.id, `${s.name} tidak dapat diakses`, now).run();
    await note(x.meta.last_row_id, s.code ? `Server merespons HTTP ${s.code}.` : 'Tidak ada respons.');
  } else if (open && results.length > 1 && results[0].up && results[1].up) {
    await db.prepare('UPDATE incidents SET resolved_at=? WHERE id=?').bind(now, open.id).run();
    await note(open.id, 'Layanan kembali normal.');
  }
}

async function history(db, now) {
  const h = Math.floor(now / 3600);
  const [sum, series, vps, peak] = await db.batch([
    db.prepare(`SELECT service, MIN(h) since,
      100.0*SUM(CASE WHEN h>?1 THEN ok END)/SUM(CASE WHEN h>?1 THEN n END) d1,
      100.0*SUM(CASE WHEN h>?2 THEN ok END)/SUM(CASE WHEN h>?2 THEN n END) d7,
      100.0*SUM(ok)/SUM(n) d30,
      SUM(CASE WHEN h>?1 THEN ms_sum END)/NULLIF(SUM(CASE WHEN h>?1 THEN ok END),0) avg,
      MAX(CASE WHEN h>?1 THEN ms_max END) max
      FROM checks_hourly WHERE h>?3 GROUP BY service`).bind(h - 24, h - 168, h - 720),
    db.prepare('SELECT service, h*3600 t, ms_sum/NULLIF(ok,0) v FROM checks_hourly WHERE h>? ORDER BY h').bind(h - 24),
    db.prepare('SELECT (ts/900)*900 t, AVG(cpu) cpu, AVG(ram) ram, AVG(disk) disk, AVG(rx) rx, AVG(tx) tx FROM vps_samples WHERE ts>? GROUP BY 1 ORDER BY 1').bind(now - 86400),
    db.prepare('SELECT AVG(cpu) cpu_avg, MAX(cpu) cpu_max, AVG(ram) ram_avg, MAX(ram) ram_max, AVG(disk) disk_avg, MAX(disk) disk_max FROM vps_samples WHERE ts>?').bind(now - 86400),
  ]);
  const services = {};
  for (const r of sum.results) {
    const age = h - r.since; // jam data tersedia
    services[r.service] = { d1: age >= 24 ? r.d1 : null, d7: age >= 168 ? r.d7 : null, d30: age >= 720 ? r.d30 : null, avg: r.avg, max: r.max,
      series: series.results.filter(x => x.service === r.service).map(x => [x.t, x.v]) };
  }
  return { at: now, services, vps: { series: vps.results, stats: peak.results[0] } };
}

export default {
  async scheduled(event, env) {
    const db = env.DB, now = Math.floor(event.scheduledTime / 1000), h = Math.floor(now / 3600);
    const [results, m] = await Promise.all([Promise.all(SERVICES.map(check)), agent(env)]);
    const stmts = results.flatMap(s => [
      db.prepare('INSERT OR REPLACE INTO checks VALUES(?,?,?,?,?)').bind(s.id, now, s.up, s.code, s.ms),
      db.prepare(`INSERT INTO checks_hourly VALUES(?1,?2,1,?3,?4,?4) ON CONFLICT(service,h) DO UPDATE SET n=n+1, ok=ok+?3, ms_sum=ms_sum+?4, ms_max=MAX(ms_max,?4)`).bind(s.id, h, s.up, s.up ? s.ms : 0),
    ]);
    if (m) stmts.push(db.prepare('INSERT OR REPLACE INTO vps_samples VALUES(?,?,?,?,?,?)').bind(now, m.cpu, m.ram.pct, m.disk.pct, m.net.rx, m.net.tx));
    await db.batch(stmts);
    for (const s of results) await incident(db, s, now);

    const row = await db.prepare('SELECT data FROM snapshot WHERE id=1').first();
    const old = row ? JSON.parse(row.data) : {};
    const hist = !old.history || now - old.history.at >= 300 ? await history(db, now) : old.history;
    const data = { at: now, services: results, history: hist, vps: m ? { ...m, at: now } : old.vps ?? null };
    await db.prepare('INSERT OR REPLACE INTO snapshot VALUES(1,?)').bind(JSON.stringify(data)).run();

    if (new Date(event.scheduledTime).getUTCMinutes() === 0) await db.batch([
      db.prepare('DELETE FROM checks WHERE ts<?').bind(now - 172800),
      db.prepare('DELETE FROM checks_hourly WHERE h<?').bind(h - 840),
      db.prepare('DELETE FROM vps_samples WHERE ts<?').bind(now - 86400),
    ]);
  },
};
