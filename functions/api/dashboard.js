const json = (body, status = 200, maxAge = 10) => Response.json(body, { status, headers: { 'cache-control': `public, max-age=${maxAge}` } });

export async function onRequestGet({ request, env, waitUntil }) {
  const key = new Request(new URL('/api/dashboard', request.url));
  const hit = await caches.default.match(key);
  if (hit) return hit;
  try {
    const db = env.DB, now = Math.floor(Date.now() / 1000);
    const [snap, inc, upd, mnt] = await db.batch([
      db.prepare('SELECT data FROM snapshot WHERE id=1'),
      db.prepare('SELECT * FROM incidents ORDER BY started_at DESC LIMIT 10'),
      db.prepare('SELECT incident_id, ts, message FROM incident_updates WHERE incident_id IN (SELECT id FROM incidents ORDER BY started_at DESC LIMIT 10) ORDER BY ts'),
      db.prepare('SELECT * FROM maintenance WHERE ends_at>? ORDER BY starts_at LIMIT 5').bind(now),
    ]);
    const data = snap.results[0] ? JSON.parse(snap.results[0].data) : null;
    let live = null;
    try {
      const r = await fetch(env.AGENT_URL, { headers: { authorization: `Bearer ${env.AGENT_TOKEN}` }, signal: AbortSignal.timeout(4000) });
      if (r.ok) live = { ...(await r.json()), at: now };
    } catch { /* VPS mati: pakai data terakhir */ }
    const last = live ?? data?.vps;
    const state = live ? 'live' : last && now - last.at < 600 ? 'stale' : 'unavailable';
    const res = json({
      now, data,
      vps: { state, ...(state === 'unavailable' ? {} : { sample: last }) },
      incidents: inc.results.map(i => ({ ...i, updates: upd.results.filter(u => u.incident_id === i.id) })),
      maintenance: mnt.results,
    });
    waitUntil(caches.default.put(key, res.clone()));
    return res;
  } catch {
    return json({ error: 'Data monitoring tidak tersedia' }, 503, 0);
  }
}
