// AIT-TBC | types.ts | Ramesh Konda | 2026-10-28 | Shared TypeScript types for campaigns, recipients, sent emails and templates
// Change log:
//   2026-10-28 RK AIT-TBC Initial version
//   2026-12-15 RK AIT-TBC COREMailing: letter templates, CORE data sources, campaign.letter

export interface Recipient {
  id: string;
  email: string;
  name: string;
  [key: string]: string;
}

export interface Attachment {
  id: string;
  file: File;
  name: string;
  size: number;
  base64?: string;
}

export interface SentEmail {
  id: string;
  recipientEmail: string;
  personalizedSubject: string;
  personalizedBody: string;
  attachments: { name: string; base64: string }[];
  sentAt: number;
  status: 'sent' | 'dry-run' | 'failed';
  error?: string;
  previewUrl?: string; // dry runs only: download link for the .eml the server wrote
  core?: { status: 'attached' | 'dry-run' | 'failed'; documentName?: string; message?: string; error?: string }; // copy saved to the loan's documents in CORE

}

export interface SentCampaign {
  id: string;
  name: string;
  emails: SentEmail[];
  totalRecipients: number;
  createdAt: number;
}

export interface Campaign {
  id: string;
  name: string;
  subject: string;
  body: string;
  recipients: Recipient[];
  attachments: Attachment[];
  status: 'draft' | 'sending' | 'completed';
  createdAt: number;
  headers: string[]; // Track available CSV columns for merge tags
  templateId: string | null; // null = plain-text email, no template
  bodyIsHtml: boolean;
  letter?: { id: string; version: number; name: string } | null; // COREMailing letter template the content came from
  source?: string | null; // 'csv' or the CORE data source key the recipients came from
}

export interface EmailTemplate {
  id: string;
  name: string;
  css: string;
  headerHtml: string;
  footerHtml: string;
  updatedAt?: number;
}

export type Step = 'info' | 'recipients' | 'content' | 'attachments' | 'review';

// ---- COREMailing ----
export type LetterStatus = 'Draft' | 'Active' | 'Retired';

export interface LetterTemplate {
  id: string;
  name: string;
  category: string;
  dataSource: string | null;
  status: LetterStatus;
  version: number;
  subject: string;
  body: string;
  designTemplateId: string | null;
  updatedBy?: string;
  updatedAt?: string;
  versions?: { version: number; subject: string; changeNote?: string; createdBy: string; createdAt: string }[];
}

export interface CoreColumn { name: string; type: 'text' | 'number' | 'date'; description: string }

export interface CoreSourceMeta {
  key: string;
  label: string;
  columns: CoreColumn[];
  filters: { column: string; values: (string | number)[] }[];
  loanIdColumn: string;
  emailColumn: string;
  maxRows: number;
}

export interface CoreQueryResult {
  columns: string[];
  total: number;
  rows: Record<string, unknown>[];
  truncated: boolean;
}

export interface CoreUser { login: string; name: string; email: string | null }
