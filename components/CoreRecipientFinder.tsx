// AIT-TBC | CoreRecipientFinder.tsx | Ramesh Konda | 2026-12-15 | COREMailing: pick loans and their parties (borrower, guarantor, ...) from CORE with filters, no SQL
// Change log:
//   2026-12-15 RK AIT-TBC Initial version

import React, { useEffect, useMemo, useState } from 'react';
import { CoreQueryResult, CoreSourceMeta } from '../types';
import { coreApi } from '../services/coreMailingApi';

interface Props {
  onUse: (rows: Record<string, unknown>[], columns: string[], meta: CoreSourceMeta) => void;
  initialSource?: string | null;
}

const CoreRecipientFinder: React.FC<Props> = ({ onUse, initialSource }) => {
  const [sources, setSources] = useState<{ key: string; label: string }[]>([]);
  const [sourceKey, setSourceKey] = useState<string>('');
  const [meta, setMeta] = useState<CoreSourceMeta | null>(null);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [loanIds, setLoanIds] = useState('');
  const [requireEmail, setRequireEmail] = useState(true);
  const [result, setResult] = useState<CoreQueryResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    coreApi.sources().then(list => {
      setSources(list);
      const first = list.find(s => s.key === initialSource) || list[0];
      if (first) setSourceKey(first.key);
    }).catch(e => setError(e.message));
  }, []);

  useEffect(() => {
    if (!sourceKey) return;
    setMeta(null); setSelected({}); setResult(null); setError(null);
    coreApi.source(sourceKey).then(setMeta).catch(e => setError(e.message));
  }, [sourceKey]);

  const toggle = (column: string, value: string) =>
    setSelected(prev => {
      const cur = prev[column] || [];
      return { ...prev, [column]: cur.includes(value) ? cur.filter(v => v !== value) : [...cur, value] };
    });

  const parsedLoanIds = useMemo(() => loanIds.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean), [loanIds]);

  const find = async () => {
    setBusy(true); setError(null);
    try {
      setResult(await coreApi.query(sourceKey, { filters: selected, loanIds: parsedLoanIds, requireEmail }));
    } catch (e: any) { setError(e.message); setResult(null); }
    finally { setBusy(false); }
  };

  const summary = (Object.entries(selected) as [string, string[]][]).filter(([, v]) => v.length).map(([k, v]) => `${k}: ${v.join(', ')}`).join(' · ');
  // Most useful columns first; GUIDs last
  const FIRST = ['Loanid', 'Clientname', 'AssociationType', 'Email', 'Lender', 'Product', 'LoanStatus'];
  const previewCols = result
    ? [...FIRST.filter(c => result.columns.includes(c)), ...result.columns.filter(c => !FIRST.includes(c) && !/GUID$/i.test(c))].slice(0, 9)
    : [];

  if (!sources.length && !error) return <div className="p-6 text-sm text-slate-400">Loading CORE data sources...</div>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4">
        <label className="text-sm font-semibold text-slate-600 flex items-center gap-2">
          Data source
          <select className="px-3 py-2 rounded-lg border bg-white" value={sourceKey} onChange={e => setSourceKey(e.target.value)}>
            {sources.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold text-slate-600 flex items-center gap-2">
          <input type="checkbox" checked={requireEmail} onChange={e => setRequireEmail(e.target.checked)} />
          Only parties with an email address
        </label>
      </div>

      {meta && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {meta.filters.map(f => (
            <fieldset key={f.column} className="border rounded-xl p-3">
              <legend className="px-1 text-xs font-bold uppercase text-slate-500">
                {f.column.replace(/([a-z])([A-Z])/g, '$1 $2')}
                {(selected[f.column]?.length || 0) > 0 && <button type="button" className="ml-2 text-blue-600 normal-case" onClick={() => setSelected(p => ({ ...p, [f.column]: [] }))}>clear</button>}
              </legend>
              <div className="max-h-40 overflow-y-auto space-y-1">
                {f.values.map(v => {
                  const s = String(v);
                  return (
                    <label key={s} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={(selected[f.column] || []).includes(s)} onChange={() => toggle(f.column, s)} />
                      {s}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
          <fieldset className="border rounded-xl p-3">
            <legend className="px-1 text-xs font-bold uppercase text-slate-500">Loan numbers (optional)</legend>
            <textarea rows={5} className="w-full border rounded-lg p-2 text-sm font-mono" placeholder="Paste loan numbers, one per line or comma separated" value={loanIds} onChange={e => setLoanIds(e.target.value)} />
            <p className="text-xs text-slate-400">{parsedLoanIds.length} loan number(s)</p>
          </fieldset>
        </div>
      )}

      <div className="flex items-center gap-3">
        <button onClick={find} disabled={!meta || busy} className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-bold shadow-md disabled:opacity-40">
          {busy ? 'Searching CORE...' : 'Find recipients'}
        </button>
        <span className="text-xs text-slate-500">{summary || 'No filters: every party in the data source'}</span>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}

      {result && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-700">
              {result.total} match(es){result.truncated ? `, showing the first ${result.rows.length} (CORE_MAX_ROWS)` : ''}
            </p>
            <button onClick={() => meta && onUse(result.rows, result.columns, meta)} disabled={!result.rows.length} className="px-4 py-2 bg-emerald-600 text-white rounded-lg text-sm font-bold shadow-md disabled:opacity-40">
              Use these {result.rows.length} recipient(s)
            </button>
          </div>
          <div className="border rounded-xl overflow-auto max-h-72">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b sticky top-0"><tr>{previewCols.map(c => <th key={c} className="p-2 whitespace-nowrap">{c}</th>)}</tr></thead>
              <tbody className="divide-y">
                {result.rows.slice(0, 50).map((r, i) => (
                  <tr key={i}>{previewCols.map(c => <td key={c} className="p-2 whitespace-nowrap">{String(r[c] ?? '')}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.rows.length > 50 && <p className="text-xs text-slate-400">Preview shows 50 rows; all {result.rows.length} are used.</p>}
        </div>
      )}
    </div>
  );
};

export default CoreRecipientFinder;
