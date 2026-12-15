// AIT-TBC | auth.mjs | Ramesh Konda | 2026-12-15 | COREMailing sign-in against CORE users (iO_Security_MasterReference), for embedding in Processing Centre > Web Reports
// Change log:
//   2026-12-15 RK AIT-TBC Initial version

// AUTH_MODE (default off):
//   off      no sign-in (local dev only; refused when APP_ENV=prod)
//   core     the user is checked against CORE by dbo.sp_AMAL_CORE_COREMailing_ValidateUser
//            (sql/03_sp_AMAL_CORE_COREMailing_ValidateUser.sql). Two ways in:
//              1. Ticket hand-off: CORE's Web Reports URL opens /sso?login=<SMR_Login_ID>&ticket=<SMR_AuthCode>.
//                 The proc checks the ticket against SMR_AuthCode and its age against SMR_TicketIssuedUTC.
//              2. Password form, only if CORE_PASSWORD_VERIFY_PROC is set: that proc must verify the password with
//                 CORE's own scheme. This app never reads SMR_Password and never stores a password.
//            Both paths refuse disabled (SMR_IsDisabled) and locked-out users inside the proc.
// After sign-in the browser holds an HMAC-signed, HttpOnly session cookie (SESSION_SECRET), valid SESSION_HOURS.
import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';

const COOKIE = 'cm_session';
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const fromB64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

const parseCookies = (header = '') =>
  Object.fromEntries(header.split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));

export const createAuth = (env, db) => {
  const mode = env.AUTH_MODE || 'off';
  const hours = Number(env.SESSION_HOURS || 8);
  const secret = env.SESSION_SECRET || (mode === 'off' ? randomBytes(32).toString('hex') : '');
  const validateProc = env.CORE_VALIDATE_USER_PROC || 'dbo.sp_AMAL_CORE_COREMailing_ValidateUser';
  const passwordProc = env.CORE_PASSWORD_VERIFY_PROC || '';
  const ticketMinutes = Number(env.CORE_TICKET_MAX_AGE_MINUTES || 10);
  const failures = new Map(); // login -> { count, until }: slows guessing before CORE's own lockout kicks in

  const sign = (payload) => {
    const body = b64url(JSON.stringify(payload));
    return `${body}.${b64url(createHmac('sha256', secret).update(body).digest())}`;
  };
  const verifyToken = (token) => {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    const expected = createHmac('sha256', secret).update(body).digest();
    const given = fromB64url(sig);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const p = JSON.parse(fromB64url(body).toString('utf8'));
    return p.exp > Date.now() ? p : null;
  };

  const cookie = (req, value, maxAgeSec) => {
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
  };

  const throttled = (login) => {
    const f = failures.get(login.toLowerCase());
    return f && f.until > Date.now();
  };
  const noteFailure = (login) => {
    const k = login.toLowerCase();
    const f = failures.get(k) || { count: 0, until: 0 };
    f.count += 1;
    if (f.count >= 5) { f.until = Date.now() + 5 * 60 * 1000; f.count = 0; }
    failures.set(k, f);
  };

  // Calls the validate proc. Result row: Result ('OK' or a reason), SMR_ID, LoginID, DisplayName, Email
  const check = async ({ login, ticket = null, password = null }, ip) => {
    const { req, T } = await db.request();
    req.input('LoginID', T.NVarChar(100), login)
      .input('ClientIP', T.NVarChar(64), String(ip || '').slice(0, 64));
    let proc = validateProc;
    if (password !== null) {
      proc = passwordProc;
      req.input('Password', T.NVarChar(256), password);
    } else {
      req.input('Ticket', T.NVarChar(256), ticket).input('MaxAgeMinutes', T.Int, ticketMinutes);
    }
    const r = await req.execute(proc);
    return r.recordset?.[0] || { Result: 'No result from CORE' };
  };

  const startSession = (req, res, row) => {
    const user = { id: row.SMR_ID, login: row.LoginID, name: row.DisplayName || row.LoginID, email: row.Email || null, exp: Date.now() + hours * 3600 * 1000 };
    res.setHeader('Set-Cookie', cookie(req, sign(user), hours * 3600));
    return user;
  };

  const signIn = async (req, res, creds) => {
    const login = String(creds.login || '').trim();
    if (!login || login.length > 100) return { ok: false, error: 'Login is required' };
    if (throttled(login)) return { ok: false, error: 'Too many attempts. Try again in a few minutes.' };
    try {
      const row = await check({ ...creds, login }, req.ip);
      if (row.Result !== 'OK') {
        noteFailure(login);
        console.warn(`[AUTH] ${login} refused: ${row.Result}`);
        // One message for every refusal, so the form can't be used to find valid logins
        return { ok: false, error: 'Sign-in refused. Open COREMailing from CORE again, or ask your CORE administrator.' };
      }
      failures.delete(login.toLowerCase());
      const user = startSession(req, res, row);
      console.log(`[AUTH] ${user.login} signed in (${creds.password !== undefined ? 'password' : 'CORE ticket'})`);
      return { ok: true, user };
    } catch (err) {
      console.error(`[AUTH] ${login}: ${err.message}`);
      return { ok: false, error: 'CORE could not be reached to check the sign-in.' };
    }
  };

  const currentUser = (req) => {
    if (mode === 'off') return { id: null, login: env.CORE_CREATED_BY || 'local', name: 'Local user (sign-in off)', email: null };
    try { return verifyToken(parseCookies(req.headers.cookie)[COOKIE]); } catch { return null; }
  };

  // Express wiring
  const install = (app) => {
    // CORE's Web Reports tab hosts the page; allow framing only from the origins listed
    const ancestors = (env.CORE_FRAME_ANCESTORS || '').split(',').map(s => s.trim()).filter(Boolean);
    app.use((req, res, next) => {
      res.setHeader('Content-Security-Policy', `frame-ancestors 'self'${ancestors.length ? ' ' + ancestors.join(' ') : ''}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer'); // the /sso URL carries a ticket
      next();
    });

    app.get('/api/auth/me', (req, res) => {
      const user = currentUser(req);
      res.json({ mode, passwordLogin: mode === 'core' && !!passwordProc, user: user ? { login: user.login, name: user.name, email: user.email } : null });
    });

    // Ticket hand-off from CORE: /sso?login=...&ticket=...  -> session cookie, then redirect without the ticket
    app.get('/sso', async (req, res) => {
      if (mode !== 'core') return res.redirect('/');
      const r = await signIn(req, res, { login: req.query.login, ticket: String(req.query.ticket || '') });
      if (!r.ok) return res.status(401).type('text/plain').send(r.error);
      res.redirect('/');
    });

    app.post('/api/auth/login', async (req, res) => {
      if (mode !== 'core' || !passwordProc) return res.status(404).json({ error: 'Password sign-in is not enabled' });
      const r = await signIn(req, res, { login: req.body?.login, password: String(req.body?.password ?? '') });
      r.ok ? res.json({ user: { login: r.user.login, name: r.user.name, email: r.user.email } }) : res.status(401).json({ error: r.error });
    });

    app.post('/api/auth/logout', (req, res) => {
      res.setHeader('Set-Cookie', cookie(req, '', 0));
      res.status(204).end();
    });

    // Everything else under /api needs a session (status stays open so the app can show the sign-in page)
    app.use('/api', (req, res, next) => {
      if (mode === 'off' || req.path === '/status' || req.path.startsWith('/auth/')) return next();
      const user = currentUser(req);
      if (!user) return res.status(401).json({ error: 'Not signed in' });
      req.user = user;
      next();
    });
  };

  // Startup checks
  const verify = () => {
    if (!['off', 'core'].includes(mode)) throw new Error(`AUTH_MODE must be off or core, not "${mode}"`);
    if (mode === 'off' && env.APP_ENV === 'prod') throw new Error('AUTH_MODE=off is not allowed with APP_ENV=prod.');
    if (mode === 'core') {
      if (!db.configured()) throw new Error('AUTH_MODE=core needs CORE_DB_SERVER and CORE_DB_NAME.');
      if (secret.length < 32) throw new Error('AUTH_MODE=core needs SESSION_SECRET (32+ random characters) in .env.local.');
    }
  };

  return { mode, install, verify, currentUser };
};
