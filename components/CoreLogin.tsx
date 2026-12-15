// AIT-TBC | CoreLogin.tsx | Ramesh Konda | 2026-12-15 | COREMailing sign-in page shown when AUTH_MODE=core and there is no session
// Change log:
//   2026-12-15 RK AIT-TBC Initial version

import React, { useState } from 'react';
import { CoreUser } from '../types';
import { coreApi } from '../services/coreMailingApi';

interface Props { passwordLogin: boolean; onSignedIn: (u: CoreUser) => void }

const CoreLogin: React.FC<Props> = ({ passwordLogin, onSignedIn }) => {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { onSignedIn((await coreApi.login(login, password)).user); }
    catch (err: any) { setError(err.message); setPassword(''); }
    finally { setBusy(false); }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border p-8 space-y-4">
        <h1 className="text-2xl font-extrabold text-slate-800">CORE<span className="text-blue-600">Mailing</span></h1>
        <p className="text-sm text-slate-600">
          Open COREMailing from CORE: <b>Processing Centre &gt; Reports &gt; Web Reports</b>. CORE signs you in automatically.
        </p>
        {passwordLogin && (
          <form onSubmit={submit} className="space-y-3">
            <p className="text-xs text-slate-400">Or sign in with your CORE login.</p>
            <input autoComplete="username" placeholder="CORE login" className="w-full px-3 py-2 border rounded-lg" value={login} onChange={e => setLogin(e.target.value)} />
            <input autoComplete="current-password" type="password" placeholder="Password" className="w-full px-3 py-2 border rounded-lg" value={password} onChange={e => setPassword(e.target.value)} />
            <button disabled={busy || !login || !password} className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg font-bold disabled:opacity-40">{busy ? 'Checking with CORE...' : 'Sign in'}</button>
          </form>
        )}
        {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>}
      </div>
    </div>
  );
};

export default CoreLogin;
