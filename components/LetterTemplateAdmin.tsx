// AIT-TBC | LetterTemplateAdmin.tsx | Ramesh Konda | 2026-12-15 | COREMailing Admin: versioned letter templates (subject + body) with merge-field picker and .docx import
// Change log:
//   2026-12-15 RK AIT-TBC Initial version

import React, { useEffect, useMemo, useState } from 'react';
import { CoreSourceMeta, EmailTemplate, LetterStatus, LetterTemplate } from '../types';
import { coreApi } from '../services/coreMailingApi';
import { findMergeTags, renderEmailHtml } from '../shared/emailRender.mjs';

interface Props {
  designs: EmailTemplate[];
}

type Draft = Pick<LetterTemplate, 'name' | 'category' | 'dataSource' | 'subject' | 'body' | 'designTemplateId'> & { changeNote: string };

const CATEGORIES = ['Ad hoc', 'Rate review', 'Arrears', 'Insurance', 'Discharge', 'Welcome', 'Other'];
const blank: Draft = { name: 'New letter', category: 'Ad hoc', dataSource: null, subject: '', body: '<p>Dear {{FirstName}}</p>\n<p></p>', designTemplateId: null, changeNote: '' };
const statusColour: Record<LetterStatus, string> = { Draft: 'bg-slate-200 text-slate-700', Active: 'bg-emerald-100 text-emerald-700', Retired: 'bg-red-100 text-red-700' };

const toBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = reject;
  r.readAsDataURL(file);
});

const LetterTemplateAdmin: React.FC<Props> = ({ designs }) => {
  const [list, setList] = useState<LetterTemplate[]>([]);
  const [sources, setSources] = useState<{ key: string; label: string }[]>([]);
  const [meta, setMeta] = useState<CoreSourceMeta | null>(null);
  const [current, setCurrent] = useState<LetterTemplate | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [viewingVersion, setViewingVersion] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = () => coreApi.letters().then(setList).catch(e => setMessage(e.message));
  useEffect(() => { reload(); coreApi.sources().then(setSources).catch(() => setSources([])); }, []);

  useEffect(() => {
    if (!draft.dataSource) { setMeta(null); return; }
    coreApi.source(draft.dataSource).then(setMeta).catch(() => setMeta(null));
  }, [draft.dataSource]);

  const open = async (id: string) => {
    setMessage(null); setViewingVersion(null);
    const t = await coreApi.letter(id);
    setCurrent(t);
    setDraft({ name: t.name, category: t.category, dataSource: t.dataSource, subject: t.subject, body: t.body, designTemplateId: t.designTemplateId, changeNote: '' });
  };
  const startNew = () => { setCurrent(null); setDraft(blank); setViewingVersion(null); setMessage(null); };

  const viewVersion = async (v: number) => {
    if (!current) return;
    const t = await coreApi.letterVersion(current.id, v);
    setViewingVersion(v);
    setDraft(d => ({ ...d, subject: t.subject, body: t.body, designTemplateId: t.designTemplateId, changeNote: `Restored from version ${v}` }));
  };

  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      const saved = await coreApi.saveLetter(current?.id || null, draft);
      setMessage(`Saved as version ${saved.version}.`);
      await reload();
      await open(saved.id);
    } catch (e: any) { setMessage(`Save failed: ${e.message}`); }
    finally { setBusy(false); }
  };

  const setStatus = async (status: LetterStatus) => {
    if (!current) return;
    try {
      await coreApi.setLetterStatus(current.id, status);
      await reload(); await open(current.id);
      setMessage(`Status set to ${status}.`);
    } catch (e: any) { setMessage(e.message); }
  };

  const importDocx = async (file?: File) => {
    if (!file) return;
    setBusy(true); setMessage(null);
    try {
      const r = await coreApi.importDocx(await toBase64(file));
      setCurrent(null);
      setDraft({ ...blank, name: file.name.replace(/\.docx$/i, ''), body: r.html, changeNote: `Imported from ${file.name}` });
      setMessage(r.unmapped.length
        ? `Imported. ${r.unmapped.length} ARMNet field code(s) have no merge name yet: ${r.unmapped.map(c => `@Field(${c})`).join(', ')}. Add them to the field map or replace them by hand before saving.`
        : 'Imported. Check the wording and merge fields, then save.');
    } catch (e: any) { setMessage(`Import failed: ${e.message}`); }
    finally { setBusy(false); }
  };

  const insert = (field: string) => setDraft(d => ({ ...d, body: `${d.body}{{${field}}}` }));

  // Merge fields used in the letter that the data source does not provide
  const unknownTags = useMemo(() => {
    if (!meta) return [];
    const names = new Set(meta.columns.map(c => c.name.toLowerCase()));
    return findMergeTags(`${draft.subject} ${draft.body}`).filter(t => {
      const m = t.match(/\{\{\s*([^}]+?)\s*\}\}|@Field\(\s*([^)]+?)\s*\)/i);
      return m && !names.has((m[1] ?? m[2]).toLowerCase());
    });
  }, [draft.subject, draft.body, meta]);

  const sample = useMemo(() => Object.fromEntries((meta?.columns || []).map(c => [c.name, `[${c.name}]`])), [meta]);
  const design = designs.find(d => d.id === draft.designTemplateId) || null;
  const previewHtml = useMemo(() => renderEmailHtml({ template: design, body: draft.body, bodyIsHtml: true, data: sample }), [design, draft.body, sample]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
      <aside className="lg:col-span-1 space-y-2">
        <div className="flex gap-2">
          <button onClick={startNew} className="flex-1 px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-bold">New letter</button>
          <label className="flex-1 px-3 py-2 bg-slate-100 rounded-lg text-sm font-bold text-center cursor-pointer" title="Convert a CORE letter saved as .docx">
            Import .docx
            <input type="file" accept=".docx" className="hidden" onChange={e => { importDocx(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </div>
        <ul className="border rounded-xl divide-y max-h-[32rem] overflow-y-auto">
          {list.length === 0 && <li className="p-3 text-sm text-slate-400">No letter templates yet.</li>}
          {list.map(t => (
            <li key={t.id}>
              <button onClick={() => open(t.id)} className={`w-full text-left p-3 hover:bg-slate-50 ${current?.id === t.id ? 'bg-blue-50' : ''}`}>
                <div className="text-sm font-semibold text-slate-800">{t.name}</div>
                <div className="text-xs text-slate-500 flex items-center gap-2">
                  <span className={`px-1.5 rounded ${statusColour[t.status]}`}>{t.status}</span> v{t.version} · {t.category}
                </div>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="lg:col-span-3 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="text-xs font-bold text-slate-500">Name
            <input className="mt-1 w-full px-3 py-2 border rounded-lg text-sm" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="text-xs font-bold text-slate-500">Category
            <select className="mt-1 w-full px-3 py-2 border rounded-lg text-sm bg-white" value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })}>
              {[...new Set([...CATEGORIES, draft.category])].map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-500">Data source (gives the merge fields)
            <select className="mt-1 w-full px-3 py-2 border rounded-lg text-sm bg-white" value={draft.dataSource || ''} onChange={e => setDraft({ ...draft, dataSource: e.target.value || null })}>
              <option value="">Any (CSV or CORE)</option>
              {sources.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-500">Design (header, footer, styles)
            <select className="mt-1 w-full px-3 py-2 border rounded-lg text-sm bg-white" value={draft.designTemplateId || ''} onChange={e => setDraft({ ...draft, designTemplateId: e.target.value || null })}>
              <option value="">None</option>
              {designs.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        </div>

        {meta && (
          <div className="p-3 bg-slate-50 border rounded-xl flex flex-wrap gap-1.5">
            {meta.columns.map(c => (
              <button key={c.name} title={c.description || c.name} onClick={() => insert(c.name)} className="px-2 py-1 bg-white border rounded text-[11px] font-bold text-blue-600 hover:bg-blue-50">{`{{${c.name}}}`}</button>
            ))}
          </div>
        )}

        <input placeholder="Subject" className="w-full px-3 py-2 border rounded-lg font-semibold" value={draft.subject} onChange={e => setDraft({ ...draft, subject: e.target.value })} />
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <textarea rows={16} className="w-full px-3 py-2 border rounded-lg font-mono text-xs" value={draft.body} onChange={e => setDraft({ ...draft, body: e.target.value })} />
          <iframe title="Letter preview" className="w-full h-96 border rounded-lg bg-white" sandbox="" srcDoc={previewHtml} />
        </div>

        {unknownTags.length > 0 && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800">
            Not provided by this data source: {unknownTags.join(', ')}. They will be left as typed in the email.
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <input placeholder="What changed (saved with the version)" className="flex-1 min-w-[14rem] px-3 py-2 border rounded-lg text-sm" value={draft.changeNote} onChange={e => setDraft({ ...draft, changeNote: e.target.value })} />
          <button onClick={save} disabled={busy} className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-bold disabled:opacity-40">
            {current ? 'Save new version' : 'Create letter'}
          </button>
          {current && current.status !== 'Active' && <button onClick={() => setStatus('Active')} className="px-3 py-2 bg-emerald-600 text-white rounded-lg text-sm font-bold">Make active</button>}
          {current && current.status === 'Active' && <button onClick={() => setStatus('Retired')} className="px-3 py-2 bg-red-50 text-red-700 border border-red-200 rounded-lg text-sm font-bold">Retire</button>}
          {current && current.status === 'Retired' && <button onClick={() => setStatus('Draft')} className="px-3 py-2 bg-slate-100 rounded-lg text-sm font-bold">Back to draft</button>}
        </div>
        {message && <p className="text-sm text-slate-600">{message}</p>}
        <p className="text-xs text-slate-400">Only <b>Active</b> letters are offered when building a campaign. Saving always adds a version; earlier versions are kept.</p>

        {current?.versions && current.versions.length > 0 && (
          <div className="border rounded-xl">
            <div className="px-3 py-2 text-xs font-bold uppercase text-slate-500 border-b">Version history</div>
            <ul className="divide-y text-sm max-h-48 overflow-y-auto">
              {current.versions.map(v => (
                <li key={v.version} className="px-3 py-2 flex items-center gap-3">
                  <span className="font-mono text-xs">v{v.version}</span>
                  <span className="flex-1 truncate">{v.changeNote || v.subject}</span>
                  <span className="text-xs text-slate-400">{v.createdBy} · {new Date(v.createdAt).toLocaleString('en-AU')}</span>
                  <button onClick={() => viewVersion(v.version)} className={`text-xs font-bold ${viewingVersion === v.version ? 'text-slate-400' : 'text-blue-600'}`}>Load</button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
};

export default LetterTemplateAdmin;
