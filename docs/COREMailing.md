<!--
AIT-TBC | COREMailing.md | Ramesh Konda | 2026-12-15 | Design and setup of COREMailing (MassMailer Pro integrated with CORE / ARMNet)
Change log:
  2026-12-15 RK AIT-TBC Initial version
-->

# COREMailing

COREMailing is MassMailer Pro run from inside CORE. It answers the four stakeholder requests:

| Request | What COREMailing does |
|---|---|
| Ad hoc emails from CORE letter templates | **Letter templates**, versioned and stored in CORE (`AMAL_COREMailing_Template`), picked in the campaign's Template step. Old CORE Word letters can be converted once (.doc to .docx to template). |
| Open from CORE, checked against CORE users | Runs as a **Web Reports URL** in Processing Centre. Sign-in is checked against `iO_Security_MasterReference` by a stored procedure; the app never reads `SMR_Password`. |
| Rate review letters with field codes from the DB | **Data source views** (`vw_AMAL_COREMailing_RateReview`). Every column is a readable merge field such as `{{NewRate}}` or `{{EffectiveDate}}`. No `@Field(nnnn)` codes in templates. |
| Pick loans and customers by association type, no custom SQL | **Find in CORE** on the Recipients step: tick Borrower, Guarantor, lender, product, status, or paste loan numbers. The server builds a parameterised query over an allowed view. |

Everything new is off or in dry run by default, like the rest of the app: no email is sent unless `SEND_ENABLED=true`, and nothing is written to loan documents unless `CORE_ATTACH_ENABLED=true` and `CORE_DB_DRYRUN=false`.

## How it fits together

```mermaid
flowchart LR
    CORE["CORE desktop<br/>Processing Centre > Web Reports"] -- "/sso?login=…&ticket=…" --> SRV
    subgraph SRV["COREMailing server (Node, server/index.mjs)"]
      AUTH["auth.mjs<br/>session cookie"]
      DATA["coreData.mjs<br/>recipient finder"]
      LET["letterTemplates.mjs<br/>versions"]
      MAIL["mail.mjs<br/>.eml / SMTP"]
      ARC["core.mjs<br/>save to loan"]
    end
    AUTH -- "sp_AMAL_CORE_COREMailing_ValidateUser" --> DB[("ARMNet database")]
    DATA -- "SELECT … FROM vw_AMAL_COREMailing_*<br/>(parameterised)" --> DB
    LET -- "AMAL_COREMailing_Template / _TemplateVersion" --> DB
    ARC -- "sp_PublishSSRSDocs" --> DB
    MAIL --> SMTP[["SMTP"]]
```

One Node process serves the built app (`dist/`) and the API, so CORE needs a single URL.

## 1. Sign-in from CORE

CORE's Web Reports tab is a browser control that opens a URL (the screenshot showed it pointed at `http://sql-test-01`). COREMailing is set up as one of those URLs.

**Ticket hand-off (built, preferred).** The URL is `https://<server>/sso?login=<SMR_Login_ID>&ticket=<SMR_AuthCode>`. `dbo.sp_AMAL_CORE_COREMailing_ValidateUser` accepts the user only if:

- the ticket matches `SMR_AuthCode`, and `SMR_TicketIssuedUTC` is within `CORE_TICKET_MAX_AGE_MINUTES` (default 10);
- `SMR_IsDisabled` is not set;
- `SMR_LastLockoutTime` is older than 30 minutes.

It writes every attempt to `AMAL_COREMailing_LoginAudit`. On success the server sets an HMAC-signed, HttpOnly session cookie (`SESSION_SECRET`, `SESSION_HOURS`) and redirects to `/`, which drops the ticket from the address bar. Refusals all show the same message, and five failures pause that login for five minutes.

**Password form (optional, not active).** Only if `CORE_PASSWORD_VERIFY_PROC` names a proc that checks the password with CORE's own scheme. We don't know that scheme, so nothing guesses it, and the app never selects `SMR_Password`.

**Open question.** Can a Web Reports URL include the user's login and current `SMR_AuthCode`, and does CORE refresh them at login? If not, the options are:

- Windows authentication through IIS, mapping the domain user to `SMR_EnvironmentUserName`;
- a small CORE-side step that writes a one-time ticket before opening the URL.

`AUTH_MODE=off` is for local development and is refused when `APP_ENV=prod`.

## 2. Recipient finder (association types without SQL)

A *data source* is a view with one row per **loan party**, meaning a loan plus a client plus how they are associated. `sql/01_vw_AMAL_COREMailing_DataSources.sql` defines two:

- `vw_AMAL_COREMailing_LoanParty`: LoanGUID, Loanid, Lender, Product, LoanStatus, State, ClientGUID, Clientname, FirstName, **AssociationType**, Email, Mobile, Balance
- `vw_AMAL_COREMailing_RateReview`: the same plus CurrentRate, NewRate, RateChange, EffectiveDate, CurrentRepayment, NewRepayment, RepaymentFrequency, ReviewBatch

The views currently hold the **column contract only** (`WHERE 1 = 0`). The joins from CORE's loan-to-client association tables still need filling in (see Open items).

How a search runs:

- The UI shows a tick-list for each column in `CORE_FILTER_COLUMNS` that exists in the view. The values come from `SELECT DISTINCT`.
- Users can also paste loan numbers and choose whether to keep only parties with an email address.
- The server accepts only views listed in `CORE_DATA_SOURCES` and only columns that exist in that view (read from `sys.columns`). Values are always SQL parameters, so users never type SQL.
- Results are capped at `CORE_MAX_ROWS` (default 5,000), and each query is logged with the user and filters.
- When the results are used, each row becomes a recipient. A person who is both borrower and guarantor on the same loan gets **one** email.
- Every column becomes a merge field. `LoanGUID` is what lets the sent `.eml` be saved to the loan through `sp_PublishSSRSDocs`, as before.

To add a data source (for example arrears or insurance expiry), create another view with the same contract and add it to `CORE_DATA_SOURCES`. No code change is needed. Column descriptions (`MS_Description`) show as tooltips on the merge-field buttons.

## 3. Letter templates (our own, versioned, in CORE)

CORE's letters are Word 97 `.doc` files in `iO_Control_DocumentMaster.XDT_Base64Data` with `@Field(nnnn)` codes. As agreed, COREMailing has its own template management instead:

- **Template**: name, category (Ad hoc, Rate review, Arrears, …), data source, status (**Draft**, then **Active**, then **Retired**).
- **Version**: subject, HTML body, design (Admin header, footer and CSS), change note, author, time. Every save adds a version and old versions never change. Each send is logged with the template id and version.
- Only **Active** templates are offered in the campaign builder, filtered to those that fit the chosen data source.
- The editor shows the data source's merge fields as buttons, a live preview, and a warning for any merge field the data source doesn't provide.
- Storage: `COREMAILING_TEMPLATE_STORE=core` uses `sql/02_AMAL_COREMailing_Template.sql`, and `file` uses `data/letters.json` (dev).

**Moving an existing CORE letter across (one-off):**

1. On a PC with Word: `.\scripts\Export-CoreTemplates.ps1 -Server <UAT> -Database <ARMNet db> -NameLike '%Rate%'`. This reads `iO_Control_DocumentMaster` (read-only) and saves each letter as `.docx`.
2. In COREMailing, go to Admin > Letter templates > **Import .docx**. `@Field(688)` becomes `{{Loanid}}` through the field map (`config/fieldmap.json` or `AMAL_COREMailing_FieldMap`), and any codes it can't map are listed.
3. Tidy the wording, save, and click **Make active**.

The field map was started from the codes in *Rate Change Confirmation Letter PI (Greater Lending) 903919* (688, 1012167, 1012169, 1013155, 1012956, 7611). Please confirm the names. Codes 1012153, 1012154, 9524, 1012002, 1012762 and 1012172 (address lines, security property, balance, repayment type) still need a merge name and a matching view column.

## 4. Rate review

Pick **Rate review** as the data source, filter by `ReviewBatch`, lender or product, choose an Active *Rate review* letter, review the preview and launch. Values are formatted in the view (`dd/MM/yyyy`, `6.49%`, `$2,345.67`) with `CONVERT`, not `FORMAT()`, because of compat level 110. The template only places them.

## Setup

1. **SQL (UAT first)**: run `sql/01…`, `02…` and `03…` in the ARMNet database. All three are re-runnable.
2. **Fill in the views** with the real loan, client and association joins, then check them with the verification queries at the end of `01…`.
3. **Server**: run `npm ci && npm run build` and set `APP_ENV=test`. Put `SESSION_SECRET` (and `SMTP_*` when sending) in `.env.local`, then start with `npm run server`. Behind IIS or HTTPS, set `TRUST_PROXY=true`.
4. **CORE**: add a Web Reports entry whose URL is `https://<server>/sso?login=…&ticket=…`, using the tokens CORE supports (open question above).
5. Check the sign-in audit: `SELECT TOP 20 * FROM dbo.AMAL_COREMailing_LoginAudit ORDER BY AuditID DESC`.

| Setting | dev | test | prod |
|---|---|---|---|
| `CORE_DATA_MODE` | sample | db | db |
| `AUTH_MODE` | off | core | core |
| `COREMAILING_TEMPLATE_STORE` | file | core | core |

`CORE_DATA_MODE=sample` uses `samples/core/LoanParty.json` and `RateReview.json` (fictional data) so the screens work without CORE.

## Open items (need Ramesh / CORE knowledge)

1. Loan-to-client association tables and the association-type lookup, to fill `vw_AMAL_COREMailing_LoanParty`.
2. Where the rate review batch lives (current and new rate, new repayment, effective date), for `vw_AMAL_COREMailing_RateReview`.
3. Whether Web Reports can pass `SMR_Login_ID` and `SMR_AuthCode` in the URL, and how fresh `SMR_TicketIssuedUTC` is.
4. Merge names for the remaining `@Field` codes, and whether CORE has a field-definition table we can read them from.
5. UAT server and database names, and the host (IIS on an app server, or a Windows service) and HTTPS certificate.
6. A Jira ticket to replace `AIT-TBC` in the file headers.

## Dependent apps

There are new `AMAL_` tables, views and procs, plus read-only use of `iO_Security_MasterReference` and `iO_Control_DocumentMaster`. No ARMNet objects are changed. Saving to loans still goes through `sp_PublishSSRSDocs`, the same as the SMS CLR. Nothing here is used by xChange v6/v8, LIXI, EOD or reports.
