import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import worker from '../src/index.mjs';

// Exercise the Worker's HTTP routes against SQLite with the D1 methods it uses.
function d1(sqlite) {
  function prepare(sql, params = []) {
    const stmt = sqlite.prepare(sql);
    return {
      bind: (...values) => prepare(sql, values),
      run: () => stmt.run(...params),
      first: () => stmt.get(...params),
      all: () => ({ results: stmt.all(...params) }),
    };
  }
  return {
    prepare,
    batch(statements) {
      sqlite.exec('BEGIN');
      try {
        statements.forEach((stmt) => stmt.run());
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

test('session IPs stay private and exclusions affect only the ten recent sessions', async (t) => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(`CREATE TABLE visitor_recent_visits (
    visitor_key TEXT PRIMARY KEY, country TEXT NOT NULL, city TEXT NOT NULL, visited_at TEXT NOT NULL
  )`);
  sqlite.exec("INSERT INTO visitor_recent_visits VALUES ('legacy', 'US', 'Legacy', '2000-01-01')");
  sqlite.exec(readFileSync(new URL('../upgrades/session-client-ip.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../upgrades/session-region.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const env = { DB: d1(sqlite) };
  const api = async (request) => {
    const response = await worker.fetch(request, env);
    assert.equal(response.status, 200);
    return response.json();
  };
  const post = (session, ip, city, location = {}) => {
    const url = new URL('https://example.test/visits?location=1&path=/about');
    url.searchParams.set('visitor', session.padEnd(16, '_'));
    url.searchParams.set('ip', '192.0.2.250');
    const headers = { 'X-Forwarded-For': '192.0.2.250' };
    if (ip) headers['CF-Connecting-IP'] = ip;
    const request = new Request(url, { method: 'POST', headers });
    request.cf = { city, country: 'US', latitude: '42.3', longitude: '-71.1', ...location };
    return api(request);
  };
  const stats = () => api(new Request('https://example.test/stats'));
  const map = () => api(new Request('https://example.test/visits'));
  await post('unknown', null, 'Missing IP');
  for (let i = 0; i < 11; i += 1) await post('repeat' + i, '192.0.2.10', 'Excluded IPv4');
  await post('ipv6', '2001:0db8:0000:0000:0000:0000:0000:0001', 'Excluded IPv6');
  await post('ipv6', '192.0.2.20', 'Later network');
  await post('visible', '192.0.2.20', 'Visible', { region: 'Massachusetts', regionCode: 'MA' });

  const stored = sqlite.prepare('SELECT client_ip FROM visitor_recent_visits WHERE city = ?');
  assert.equal(stored.get('Legacy').client_ip, null);
  assert.equal(stored.get('Missing IP').client_ip, null);
  assert.equal(stored.get('Excluded IPv6').client_ip, '2001:db8::1');
  const before = await stats();
  const locations = await map();
  assert.equal(before.recentVisits.length, 10);
  assert.equal(before.summary.today, 15);
  assert.deepEqual(before.paths, [{ path: '/about', visits: 15 }]);
  assert.equal(locations.locations[0].visits, 15);

  env.RECENT_SESSION_EXCLUDED_IPS = '192.0.2.10,\n2001:DB8::1';
  const after = await stats();
  assert.deepEqual(after.recentVisits.map((v) => v.city).sort(), ['Legacy', 'Missing IP', 'Visible']);
  assert.equal(after.recentVisits.find((v) => v.city === 'Visible').region, 'Massachusetts');
  assert.equal(after.recentVisits.find((v) => v.city === 'Legacy').region, null);
  assert.deepEqual({ ...after, recentVisits: before.recentVisits }, before);
  assert.deepEqual(await map(), locations);
  assert.doesNotMatch(JSON.stringify([before, after, locations]), /192\.0\.2\.|2001:db8|client_ip/i);
  env.RECENT_SESSION_EXCLUDED_IPS = '';
  assert.deepEqual(await stats(), before);

  env.RECENT_SESSION_EXCLUDED_IPS = '192.0.2.10';
  await post('excluded-map', '192.0.2.10', 'Ottawa', {
    country: 'CA', regionCode: 'ON', latitude: '45.42', longitude: '-75.69',
  });
  const withExcluded = await stats();
  assert.ok(!withExcluded.recentVisits.some((visit) => visit.city === 'Ottawa'));
  assert.equal(withExcluded.summary.today, before.summary.today + 1);
  assert.equal(withExcluded.paths[0].visits, before.paths[0].visits + 1);
  assert.equal((await map()).locations.find((point) => point.city === 'Ottawa').visits, 1);
  assert.equal(sqlite.prepare("SELECT region FROM visitor_recent_visits WHERE city = 'Ottawa'").get().region, 'ON');
});
