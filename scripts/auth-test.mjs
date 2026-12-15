// AIT-TBC | auth-test.mjs | Ramesh Konda | 2026-12-15 | Tests COREMailing sign-in (ticket hand-off, signed session cookie) against a stand-in for the CORE proc
// Change log:
//   2026-12-15 RK AIT-TBC Initial version

// No database needed: the validate proc is replaced by a fake that accepts ticket "good" only.
import express from 'express';
import { createAuth } from '../server/auth.mjs';

const fakeReq = () => {
  const r = { ticket: null };
  r.input = (name, _type, value) => { if (name === 'Ticket') r.ticket = value; return r; };
  r.execute = async () => ({ recordset: [r.ticket === 'good'
    ? { Result: 'OK', SMR_ID: '1', LoginID: 'tester', DisplayName: 'Test User', Email: null }
    : { Result: 'Ticket mismatch' }] });
  return r;
};
const db = { configured: () => true, request: async () => ({ req: fakeReq(), T: { NVarChar: () => 0, Int: 0 } }) };
const auth = createAuth({ AUTH_MODE: 'core', SESSION_SECRET: 'z'.repeat(40) }, db);
const app = express();
app.use(express.json());
auth.install(app);
app.get('/api/letters', (req, res) => res.json({ user: req.user.login }));

const server = app.listen(3922);
const base = 'http://localhost:3922';
const check = (cond, msg) => { if (!cond) throw new Error(msg); console.log(`ok - ${msg}`); };
try {
  check((await fetch(`${base}/api/letters`)).status === 401, 'API refuses requests with no session');
  const bad = await fetch(`${base}/sso?login=tester&ticket=nope`, { redirect: 'manual' });
  check(bad.status === 401 && !bad.headers.get('set-cookie'), 'wrong ticket is refused, no cookie');
  const ok = await fetch(`${base}/sso?login=tester&ticket=good`, { redirect: 'manual' });
  const setCookie = ok.headers.get('set-cookie') || '';
  check(ok.status === 302 && ok.headers.get('location') === '/', 'good ticket redirects to the app without the ticket');
  check(/HttpOnly/.test(setCookie) && /SameSite=Lax/.test(setCookie), 'session cookie is HttpOnly and SameSite=Lax');
  const cookie = setCookie.split(';')[0];
  const me = await (await fetch(`${base}/api/letters`, { headers: { cookie } })).json();
  check(me.user === 'tester', 'session cookie lets the user in');
  const tampered = cookie.slice(0, -2) + (cookie.endsWith('AA') ? 'BB' : 'AA');
  check((await fetch(`${base}/api/letters`, { headers: { cookie: tampered } })).status === 401, 'tampered cookie is refused');
  for (let i = 0; i < 5; i++) await fetch(`${base}/sso?login=slow&ticket=nope`, { redirect: 'manual' });
  const r = await fetch(`${base}/sso?login=slow&ticket=good`, { redirect: 'manual' });
  check(r.status === 401, 'five failures pause sign-in for that login');
  console.log('Auth test passed');
} catch (err) {
  console.error(`Auth test FAILED: ${err.message}`);
  process.exitCode = 1;
} finally { server.close(); }
