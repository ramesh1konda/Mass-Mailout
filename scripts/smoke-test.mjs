// AIT-TBC | smoke-test.mjs | Ramesh Konda | 2026-10-28 | CI smoke test: starts the mail server in dry-run mode and checks its API
// Change log:
//   2026-10-28 RK AIT-TBC Initial version
//   2026-12-15 RK AIT-TBC COREMailing checks: sample recipient finder, letter template versions, docx field-code conversion, sign-in gate

// Never sends email: SEND_ENABLED and CORE_ATTACH_ENABLED are forced off for the child server.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const port = 3901;
// Production refuses AUTH_MODE=off, so there the smoke test only checks that sign-in is enforced
const appEnv = process.env.APP_ENV || 'dev';
const prod = appEnv === 'prod';
const work = mkdtempSync(join(tmpdir(), 'massmailout-smoke-'));
const server = spawn(process.execPath, ['server/index.mjs'], {
  env: {
    ...process.env,
    APP_ENV: process.env.APP_ENV || 'dev',
    SEND_ENABLED: 'false',
    CORE_ATTACH_ENABLED: 'false',
    MAIL_SERVER_PORT: String(port),
    MAIL_FROM: 'Smoke Test <smoke@example.com>',
    DRY_RUN_DIR: join(work, 'out'),
    TEMPLATES_FILE: join(work, 'templates.json'),
    LETTERS_FILE: join(work, 'letters.json'),
    CORE_DATA_MODE: 'sample',
    COREMAILING_TEMPLATE_STORE: 'file',
    AUTH_MODE: prod ? 'core' : 'off',
    ...(prod ? { CORE_DB_SERVER: 'smoke-no-server', CORE_DB_NAME: 'smoke-no-db', SESSION_SECRET: randomBytes(32).toString('hex') } : {}),
  },
  stdio: ['ignore', 'inherit', 'inherit'],
});

const base = `http://localhost:${port}`;
const check = (cond, msg) => { if (!cond) throw new Error(msg); console.log(`ok - ${msg}`); };

try {
  for (let i = 0; ; i++) {
    try { await fetch(`${base}/api/status`); break; } catch { if (i > 50) throw new Error('server did not start'); await new Promise(r => setTimeout(r, 200)); }
  }
  const status = await (await fetch(`${base}/api/status`)).json();
  check(status.sendEnabled === false, `status reports dry-run mode (${status.appEnv})`);
  check(status.appEnv === appEnv, 'server picked up APP_ENV');
  if (prod) {
    check(status.coreMailing.auth === 'core', 'production runs with CORE sign-in');
    for (const path of ['/api/templates', '/api/letters', '/api/core/sources']) {
      check((await fetch(`${base}${path}`)).status === 401, `${path} needs a CORE sign-in`);
    }
    const send = await fetch(`${base}/api/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    check(send.status === 401, '/api/send needs a CORE sign-in');
    console.log('Smoke test passed (production: sign-in enforced; other checks run in dev/test)');
    server.kill(); rmSync(work, { recursive: true, force: true }); process.exit(0);
  }

  const templates = await (await fetch(`${base}/api/templates`)).json();
  check(Array.isArray(templates) && templates.length > 0, 'templates endpoint returns the default template');

  const send = await (await fetch(`${base}/api/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to: 'client@example.com', subject: 'Smoke 560246', html: '<html><body><p>Dear Client</p></body></html>',
      attachments: [{ name: 'a.txt', base64: Buffer.from('hello').toString('base64') }],
      campaign: 'smoke', batchId: 'ci', mergeData: { Loanid: '560246', Clientname: 'Client' },
    }),
  })).json();
  check(send.status === 'dry-run' && send.preview, 'send returns dry-run with an .eml preview');

  const eml = await (await fetch(`${base}${send.preview}`)).text();
  check(/Subject: Smoke 560246/.test(eml) && /filename=a\.txt/.test(eml), 'preview .eml has the subject and attachment');

  const bad = await fetch(`${base}/api/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: 'nope', subject: 'x' }) });
  check(bad.status === 400, 'invalid recipient is rejected');
  // ---- COREMailing ----
  const post = (path, body, method = 'POST') => fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const sources = await (await fetch(`${base}/api/core/sources`)).json();
  check(sources.some(s => s.key === 'LoanParty') && sources.some(s => s.key === 'RateReview'), 'sample data sources listed');
  const meta = await (await fetch(`${base}/api/core/sources/LoanParty`)).json();
  check(meta.filters.some(f => f.column === 'AssociationType' && f.values.includes('Guarantor')), 'AssociationType filter offers Guarantor');
  const guarantors = await (await post('/api/core/sources/LoanParty/query', { filters: { AssociationType: ['Guarantor'] }, requireEmail: true })).json();
  check(guarantors.total > 0 && guarantors.rows.every(r => r.AssociationType === 'Guarantor' && r.Email.includes('@')), `guarantor filter returns only guarantors with email (${guarantors.total})`);
  const badCol = await post('/api/core/sources/LoanParty/query', { filters: { 'x; DROP TABLE y': ['1'] } });
  check(badCol.status === 400, 'unknown filter column is rejected');

  const created = await (await post('/api/letters', { name: 'Rate review', category: 'Rate review', dataSource: 'RateReview', subject: 'Your new rate {{NewRate}}', body: '<p>Dear {{FirstName}}</p>' })).json();
  check(created.version === 1 && created.status === 'Draft', 'letter template created as Draft v1');
  const v2 = await (await post(`/api/letters/${created.id}`, { ...created, body: '<p>Dear {{FirstName}}, from {{EffectiveDate}}</p>', changeNote: 'add date' }, 'PUT')).json();
  check(v2.version === 2, 'saving adds version 2');
  const v1 = await (await fetch(`${base}/api/letters/${created.id}/versions/1`)).json();
  check(v1.body === '<p>Dear {{FirstName}}</p>', 'version 1 is unchanged');
  const active = await (await post(`/api/letters/${created.id}/status`, { status: 'Active' })).json();
  check(active.status === 'Active', 'letter can be made Active');
  const { convertFieldCodes } = await import('../server/letterTemplates.mjs');
  const conv = convertFieldCodes('Loan @Field(688) @Field(9524)', { 688: 'Loanid' });
  check(conv.html === 'Loan {{Loanid}} @Field(9524)' && conv.unmapped[0] === '9524', 'ARMNet field codes map to merge names; unmapped are reported');
  console.log('Smoke test passed');
} catch (err) {
  console.error(`Smoke test FAILED: ${err.message}`);
  process.exitCode = 1;
} finally {
  server.kill();
  rmSync(work, { recursive: true, force: true });
}
