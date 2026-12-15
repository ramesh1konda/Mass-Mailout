// AIT-TBC | letterTemplates.mjs | Ramesh Konda | 2026-12-15 | COREMailing letter templates: versioned subject + body, stored in CORE or a local JSON file
// Change log:
//   2026-12-15 RK AIT-TBC Initial version

// Replaces CORE's .doc letter templates for email. A letter template is a subject and an HTML body with readable
// merge fields ({{Clientname}}, {{NewRate}}), tied to a data source (which CORE view feeds it) and optionally to an
// Admin design (header/footer/CSS). Every save is a new immutable version, so a sent email can always be traced to
// the exact wording used. Status: Draft (editable, not offered to senders) -> Active -> Retired.
//
// COREMAILING_TEMPLATE_STORE=core keeps them in CORE (dbo.AMAL_COREMailing_Template / _TemplateVersion,
// sql/02_AMAL_COREMailing_Template.sql); anything else uses LETTERS_FILE (default data/letters.json).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export const STATUSES = ['Draft', 'Active', 'Retired'];

const clean = (t = {}) => ({
  name: String(t.name || 'Untitled').slice(0, 200),
  category: String(t.category || 'Ad hoc').slice(0, 100),
  dataSource: t.dataSource ? String(t.dataSource).slice(0, 100) : null,
  subject: String(t.subject || '').slice(0, 500),
  body: String(t.body || ''),
  designTemplateId: t.designTemplateId ? String(t.designTemplateId).slice(0, 100) : null,
  changeNote: String(t.changeNote || '').slice(0, 500),
});

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

// ---- JSON file store (dev, or no CORE connection) --------------------------------------------------
const fileStore = (file) => {
  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);
  const write = (list) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(list, null, 2)); };
  const head = (t) => {
    const v = t.versions.find(x => x.version === t.currentVersion);
    return { id: t.id, name: t.name, category: t.category, dataSource: t.dataSource, status: t.status, version: t.currentVersion,
      subject: v.subject, body: v.body, designTemplateId: v.designTemplateId, updatedBy: v.createdBy, updatedAt: v.createdAt };
  };
  return {
    async list() { return read().map(head); },
    async get(id) {
      const t = read().find(x => x.id === id);
      return t ? { ...head(t), versions: t.versions.map(({ body, ...v }) => v).reverse() } : null;
    },
    async getVersion(id, version) {
      const t = read().find(x => x.id === id);
      const v = t?.versions.find(x => x.version === Number(version));
      return v ? { ...head(t), ...v } : null;
    },
    async save(id, input, user) {
      const list = read();
      const c = clean(input);
      const now = new Date().toISOString();
      let t = id ? list.find(x => x.id === id) : null;
      if (id && !t) return null;
      if (!t) {
        t = { id: randomUUID(), status: 'Draft', currentVersion: 0, versions: [] };
        list.push(t);
      }
      Object.assign(t, { name: c.name, category: c.category, dataSource: c.dataSource });
      t.currentVersion += 1;
      t.versions.push({ version: t.currentVersion, subject: c.subject, body: c.body, designTemplateId: c.designTemplateId, changeNote: c.changeNote, createdBy: user, createdAt: now });
      write(list);
      return head(t);
    },
    async setStatus(id, status, user) {
      const list = read();
      const t = list.find(x => x.id === id);
      if (!t) return null;
      t.status = status;
      t.statusBy = user;
      write(list);
      return head(t);
    },
  };
};

// ---- CORE store ---------------------------------------------------------------------------------------
const coreStore = (db) => {
  const HEAD_SQL = `
    SELECT CAST(t.TemplateGUID AS VARCHAR(36)) AS id, t.Name AS name, t.Category AS category, t.DataSource AS dataSource,
           t.Status AS status, t.CurrentVersion AS version, v.Subject AS subject, v.BodyHtml AS body,
           v.DesignTemplateID AS designTemplateId, v.CreatedBy AS updatedBy, v.CreatedAtUTC AS updatedAt
    FROM dbo.AMAL_COREMailing_Template t
    JOIN dbo.AMAL_COREMailing_TemplateVersion v ON v.TemplateID = t.TemplateID AND v.VersionNo = t.CurrentVersion`;
  return {
    async list() {
      const { req } = await db.request();
      return (await req.query(`${HEAD_SQL} ORDER BY t.Category, t.Name`)).recordset;
    },
    async get(id) {
      const { req, T } = await db.request();
      const r = await req.input('G', T.UniqueIdentifier, id).query(`
        ${HEAD_SQL} WHERE t.TemplateGUID = @G;
        SELECT v.VersionNo AS version, v.Subject AS subject, v.DesignTemplateID AS designTemplateId, v.ChangeNote AS changeNote,
               v.CreatedBy AS createdBy, v.CreatedAtUTC AS createdAt
        FROM dbo.AMAL_COREMailing_TemplateVersion v JOIN dbo.AMAL_COREMailing_Template t ON t.TemplateID = v.TemplateID
        WHERE t.TemplateGUID = @G ORDER BY v.VersionNo DESC;`);
      const h = r.recordsets[0][0];
      return h ? { ...h, versions: r.recordsets[1] } : null;
    },
    async getVersion(id, version) {
      const { req, T } = await db.request();
      const r = await req.input('G', T.UniqueIdentifier, id).input('V', T.Int, Number(version)).query(`
        SELECT CAST(t.TemplateGUID AS VARCHAR(36)) AS id, t.Name AS name, t.Category AS category, t.DataSource AS dataSource,
               t.Status AS status, v.VersionNo AS version, v.Subject AS subject, v.BodyHtml AS body, v.DesignTemplateID AS designTemplateId,
               v.ChangeNote AS changeNote, v.CreatedBy AS createdBy, v.CreatedAtUTC AS createdAt
        FROM dbo.AMAL_COREMailing_Template t
        JOIN dbo.AMAL_COREMailing_TemplateVersion v ON v.TemplateID = t.TemplateID AND v.VersionNo = @V
        WHERE t.TemplateGUID = @G`);
      return r.recordset[0] || null;
    },
    async save(id, input, user) {
      const c = clean(input);
      const { req, T } = await db.request();
      const r = await req
        .input('TemplateGUID', T.UniqueIdentifier, id || null)
        .input('Name', T.NVarChar(200), c.name)
        .input('Category', T.NVarChar(100), c.category)
        .input('DataSource', T.NVarChar(100), c.dataSource)
        .input('Subject', T.NVarChar(500), c.subject)
        .input('BodyHtml', T.NVarChar(T.MAX), c.body)
        .input('DesignTemplateID', T.NVarChar(100), c.designTemplateId)
        .input('ChangeNote', T.NVarChar(500), c.changeNote)
        .input('User', T.NVarChar(255), user)
        .execute('dbo.sp_AMAL_CORE_COREMailing_TemplateSave');
      const g = r.recordset?.[0]?.TemplateGUID;
      return g ? this.list().then(l => l.find(x => x.id.toLowerCase() === String(g).toLowerCase())) : null;
    },
    async setStatus(id, status, user) {
      const { req, T } = await db.request();
      const r = await req.input('G', T.UniqueIdentifier, id).input('S', T.NVarChar(20), status).input('U', T.NVarChar(255), user).query(`
        UPDATE dbo.AMAL_COREMailing_Template SET Status = @S, UpdatedBy = @U, UpdatedAtUTC = SYSUTCDATETIME() WHERE TemplateGUID = @G;
        SELECT @@ROWCOUNT AS N;`);
      if (!r.recordset[0].N) return null;
      return (await this.list()).find(x => x.id.toLowerCase() === id.toLowerCase());
    },
  };
};

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const createLetterStore = (env, db, file) => {
  const backend = env.COREMAILING_TEMPLATE_STORE === 'core' ? 'core' : 'file';
  const store = backend === 'core' ? coreStore(db) : fileStore(file);
  const checkId = (id) => { if (!GUID_RE.test(String(id))) throw bad('Template id must be a GUID', 404); };
  return {
    backend,
    list: () => store.list(),
    get: (id) => { checkId(id); return store.get(id); },
    getVersion: (id, v) => { checkId(id); return store.getVersion(id, v); },
    save: (id, input, user) => {
      if (id) checkId(id);
      if (!String(input?.subject || '').trim()) throw bad('Subject is required');
      if (!String(input?.body || '').trim()) throw bad('Body is required');
      return store.save(id, input, user);
    },
    setStatus: (id, status, user) => {
      checkId(id);
      if (!STATUSES.includes(status)) throw bad(`Status must be one of ${STATUSES.join(', ')}`);
      return store.setStatus(id, status, user);
    },
  };
};

// ARMNet field code -> merge name, for converting old CORE letters (never used when sending)
export const loadFieldMap = async (env, db, backend) => {
  if (backend === 'core') {
    const { req } = await db.request();
    const r = await req.query('SELECT FieldCode, MergeName FROM dbo.AMAL_COREMailing_FieldMap');
    return Object.fromEntries(r.recordset.map(x => [String(x.FieldCode), x.MergeName]));
  }
  const file = env.FIELDMAP_FILE || 'config/fieldmap.json';
  if (!existsSync(file)) return {};
  const m = JSON.parse(readFileSync(file, 'utf8'));
  delete m._comment;
  return m;
};

// @Field(688) -> {{Loanid}} using the field map; codes with no mapping are left in place and reported
export const convertFieldCodes = (html, fieldMap = {}) => {
  const unmapped = new Set();
  const out = String(html).replace(/@Field\(\s*(\d+)\s*\)/gi, (tag, code) => {
    if (fieldMap[code]) return `{{${fieldMap[code]}}}`;
    unmapped.add(code);
    return tag;
  });
  return { html: out, unmapped: [...unmapped] };
};

// Word (.docx) -> HTML body, for moving existing CORE letters across. CORE stores Word 97 .doc
// (iO_Control_DocumentMaster.XDT_Base64Data): scripts/Export-CoreTemplates.ps1 saves them as .docx first.
// Word merge fields come through as «FieldName» and become {{FieldName}}; ARMNet @Field(code) goes through the field map.
export const docxToHtml = async (base64, fieldMap = {}) => {
  const { default: mammoth } = await import('mammoth');
  const r = await mammoth.convertToHtml({ buffer: Buffer.from(base64, 'base64') });
  const named = r.value.replace(/«\s*([A-Za-z0-9_ ]+?)\s*»/g, (_, f) => `{{${f.replace(/\s+/g, '')}}}`);
  const { html, unmapped } = convertFieldCodes(named, fieldMap);
  return { html, unmapped, warnings: r.messages.filter(m => m.type === 'warning').map(m => m.message).slice(0, 20) };
};
