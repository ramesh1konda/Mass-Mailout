// AIT-TBC | coreMailingApi.ts | Ramesh Konda | 2026-12-15 | COREMailing API client: sign-in, CORE recipient finder, letter templates
// Change log:
//   2026-12-15 RK AIT-TBC Initial version

import { CoreQueryResult, CoreSourceMeta, CoreUser, LetterStatus, LetterTemplate } from '../types';

const call = async <T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> => {
  const { json, ...rest } = init || {};
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...rest,
    headers: json !== undefined ? { 'Content-Type': 'application/json', ...(rest.headers || {}) } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data as T;
};

export const coreApi = {
  me: () => call<{ mode: 'off' | 'core'; passwordLogin: boolean; user: CoreUser | null }>('/api/auth/me'),
  login: (login: string, password: string) => call<{ user: CoreUser }>('/api/auth/login', { method: 'POST', json: { login, password } }),
  logout: () => call<void>('/api/auth/logout', { method: 'POST' }),

  sources: () => call<{ key: string; label: string }[]>('/api/core/sources'),
  source: (key: string) => call<CoreSourceMeta>(`/api/core/sources/${encodeURIComponent(key)}`),
  query: (key: string, body: { filters: Record<string, string[]>; loanIds: string[]; requireEmail: boolean }) =>
    call<CoreQueryResult>(`/api/core/sources/${encodeURIComponent(key)}/query`, { method: 'POST', json: body }),

  letters: () => call<LetterTemplate[]>('/api/letters'),
  letter: (id: string) => call<LetterTemplate>(`/api/letters/${id}`),
  letterVersion: (id: string, v: number) => call<LetterTemplate>(`/api/letters/${id}/versions/${v}`),
  saveLetter: (id: string | null, t: Partial<LetterTemplate> & { changeNote?: string }) =>
    call<LetterTemplate>(id ? `/api/letters/${id}` : '/api/letters', { method: id ? 'PUT' : 'POST', json: t }),
  setLetterStatus: (id: string, status: LetterStatus) => call<LetterTemplate>(`/api/letters/${id}/status`, { method: 'POST', json: { status } }),
  importDocx: (base64: string) => call<{ html: string; unmapped: string[]; warnings: string[] }>('/api/letters/import-docx', { method: 'POST', json: { base64 } }),
};
