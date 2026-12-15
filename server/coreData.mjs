// AIT-TBC | coreData.mjs | Ramesh Konda | 2026-12-15 | COREMailing recipient finder: filter loans and their parties by association type without writing SQL
// Change log:
//   2026-12-15 RK AIT-TBC Initial version

// A "data source" is a CORE view that returns one row per loan party (loan + client + association type + email),
// e.g. dbo.vw_AMAL_COREMailing_LoanParty or dbo.vw_AMAL_COREMailing_RateReview (sql/ folder).
// Every column of the view becomes a readable merge field ({{CurrentRate}}, {{Clientname}}, ...), so templates
// never need ARMNet field codes. The UI builds filters; this module turns them into a parameterised SELECT.
// Only views listed in CORE_DATA_SOURCES can be queried, and only columns that exist in that view can be filtered.
//
// CORE_DATA_MODE=sample serves samples/core/<Key>.json instead of the database, so the screens can be tried anywhere.
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const OBJECT_RE = /^(\[?[A-Za-z_][\w]*\]?\.)?\[?[A-Za-z_][\w]*\]?$/;
const MAX_IN = 500;          // values per IN list
const MAX_LOAN_IDS = 2000;   // pasted loan numbers

// "LoanParty=Loans and parties:dbo.vw_AMAL_COREMailing_LoanParty;RateReview=Rate review:dbo.vw_..."
const parseSources = (spec) =>
  String(spec || '').split(';').map(s => s.trim()).filter(Boolean).map(s => {
    const m = s.match(/^([A-Za-z0-9_]+)\s*=\s*([^:]+):\s*(.+)$/);
    if (!m) throw new Error(`CORE_DATA_SOURCES entry "${s}" should look like Key=Label:dbo.ViewName`);
    if (!OBJECT_RE.test(m[3].trim())) throw new Error(`CORE_DATA_SOURCES object "${m[3]}" is not a valid name`);
    return { key: m[1], label: m[2].trim(), object: m[3].trim() };
  });

const list = (v) => String(v || '').split(',').map(s => s.trim()).filter(Boolean);
const bracket = (name) => `[${String(name).replace(/\]/g, ']]')}]`;

export const createCoreData = (env, db) => {
  const mode = env.CORE_DATA_MODE || 'off'; // off | sample | db
  const sources = mode === 'off' ? [] : parseSources(env.CORE_DATA_SOURCES || 'LoanParty=Loans and parties:dbo.vw_AMAL_COREMailing_LoanParty');
  if (!['off', 'sample', 'db'].includes(mode)) throw new Error(`CORE_DATA_MODE must be off, sample or db, not "${mode}"`);
  const filterColumns = list(env.CORE_FILTER_COLUMNS || 'AssociationType,Lender,Product,LoanStatus,State');
  const loanIdColumn = env.CORE_LOANID_COLUMN || 'Loanid';
  const emailColumn = env.CORE_EMAIL_COLUMN || 'Email';
  const maxRows = Math.min(Number(env.CORE_MAX_ROWS || 5000), 20000);
  const metaCache = new Map();
  const has = (m, c) => m.columns.some(x => x.name === c);

  const source = (key) => {
    const s = sources.find(x => x.key === key);
    if (!s) throw Object.assign(new Error(`Unknown data source "${key}"`), { status: 404 });
    return s;
  };

  // ---- sample mode -------------------------------------------------------------------------------
  const sampleRows = (s) => {
    const file = resolve('samples/core', `${s.key}.json`);
    if (!existsSync(file)) throw new Error(`Sample file ${file} not found`);
    return JSON.parse(readFileSync(file, 'utf8'));
  };

  // ---- metadata: columns (with MS_Description) and the distinct values for each filter dropdown ----
  const meta = async (key) => {
    const s = source(key);
    if (metaCache.has(key)) return metaCache.get(key);
    let columns, values = {};
    if (mode === 'sample') {
      const rows = sampleRows(s);
      columns = Object.keys(rows[0] || {}).map(name => ({ name, type: typeof rows[0][name] === 'number' ? 'number' : 'text', description: '' }));
      for (const c of filterColumns.filter(f => columns.some(x => x.name === f))) {
        values[c] = [...new Set(rows.map(r => r[c]).filter(v => v !== null && v !== ''))].sort();
      }
    } else {
      const { req, T } = await db.request();
      const r = await req.input('Obj', T.NVarChar(256), s.object).query(`
        SELECT c.name AS Name, t.name AS TypeName, CAST(ep.value AS NVARCHAR(400)) AS Description
        FROM sys.columns c
        JOIN sys.types t ON t.user_type_id = c.user_type_id
        LEFT JOIN sys.extended_properties ep ON ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.name = 'MS_Description'
        WHERE c.object_id = OBJECT_ID(@Obj)
        ORDER BY c.column_id`);
      if (!r.recordset.length) throw new Error(`${s.object} not found (or has no columns) in ${db.database}`);
      columns = r.recordset.map(c => ({
        name: c.Name,
        type: /int|decimal|numeric|money|float|real/.test(c.TypeName) ? 'number' : /date|time/.test(c.TypeName) ? 'date' : 'text',
        description: c.Description || '',
      }));
      for (const c of filterColumns.filter(f => columns.some(x => x.name === f))) {
        const { req: q } = await db.request();
        const v = await q.query(`SELECT DISTINCT TOP (500) ${bracket(c)} AS V FROM ${s.object} WHERE ${bracket(c)} IS NOT NULL ORDER BY 1`);
        values[c] = v.recordset.map(x => x.V);
      }
    }
    const result = { key: s.key, label: s.label, columns, filters: Object.entries(values).map(([column, vals]) => ({ column, values: vals })), loanIdColumn, emailColumn, maxRows };
    metaCache.set(key, result);
    return result;
  };

  // body: { filters: { Column: [values] }, loanIds: ['560246', ...], requireEmail: true }
  const validate = async (key, body = {}) => {
    const m = await meta(key);
    const hasCol = (c) => has(m, c);
    const filters = Object.entries(body.filters || {})
      .filter(([, vals]) => Array.isArray(vals) && vals.length)
      .map(([col, vals]) => {
        if (!hasCol(col)) throw Object.assign(new Error(`Column "${col}" is not in ${m.label}`), { status: 400 });
        if (vals.length > MAX_IN) throw Object.assign(new Error(`Too many values for ${col} (max ${MAX_IN})`), { status: 400 });
        return [col, vals.map(String)];
      });
    const loanIds = [...new Set((body.loanIds || []).map(v => String(v).trim()).filter(Boolean))];
    if (loanIds.length > MAX_LOAN_IDS) throw Object.assign(new Error(`Too many loan numbers (max ${MAX_LOAN_IDS})`), { status: 400 });
    if (loanIds.length && !hasCol(loanIdColumn)) throw Object.assign(new Error(`${m.label} has no ${loanIdColumn} column`), { status: 400 });
    const requireEmail = body.requireEmail !== false && hasCol(emailColumn);
    return { m, filters, loanIds, requireEmail };
  };

  const query = async (key, body) => {
    const s = source(key);
    const { m, filters, loanIds, requireEmail } = await validate(key, body);

    if (mode === 'sample') {
      let rows = sampleRows(s).filter(r =>
        filters.every(([c, vals]) => vals.includes(String(r[c]))) &&
        (!loanIds.length || loanIds.includes(String(r[loanIdColumn]))) &&
        (!requireEmail || String(r[emailColumn] || '').includes('@')));
      return { columns: m.columns.map(c => c.name), total: rows.length, rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
    }

    // Parameterised: identifiers come from sys.columns (validated above), values are always parameters
    const { req, T } = await db.request();
    const where = [];
    let n = 0;
    for (const [col, vals] of filters) {
      const names = vals.map(v => { const p = `p${n++}`; req.input(p, T.NVarChar(400), v); return `@${p}`; });
      where.push(`${bracket(col)} IN (${names.join(', ')})`);
    }
    if (loanIds.length) {
      const names = loanIds.map(v => { const p = `p${n++}`; req.input(p, T.NVarChar(50), v); return `@${p}`; });
      where.push(`CAST(${bracket(loanIdColumn)} AS NVARCHAR(50)) IN (${names.join(', ')})`);
    }
    if (requireEmail) where.push(`${bracket(emailColumn)} LIKE N'%_@_%._%'`);
    req.input('MaxRows', T.Int, maxRows);
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const r = await req.query(`
      SELECT COUNT(*) AS Total FROM ${s.object} ${whereSql};
      SELECT TOP (@MaxRows) * FROM ${s.object} ${whereSql} ORDER BY ${has(m, loanIdColumn) ? bracket(loanIdColumn) : '1'};`);
    const total = r.recordsets[0][0].Total;
    return { columns: m.columns.map(c => c.name), total, rows: r.recordsets[1], truncated: total > maxRows };
  };


  return {
    enabled: mode !== 'off',
    mode,
    info: () => ({ mode, sources: sources.map(({ key, label }) => ({ key, label })) }),
    sources: () => sources.map(({ key, label }) => ({ key, label })),
    meta,
    query,
    clearCache: () => metaCache.clear(),
  };
};
