-- AIT-TBC | vw_AMAL_COREMailing_LoanParty, vw_AMAL_COREMailing_RateReview | Ramesh Konda | 2026-12-15 | COREMailing data sources: one row per loan party, columns become merge fields
-- Change log:
--   2026-12-15 RK AIT-TBC Initial version: column contract only (returns no rows until the CORE joins are filled in)
--
-- HOW THIS WORKS
--   COREMailing never runs free-text SQL. Users pick a data source (one of these views, listed in CORE_DATA_SOURCES)
--   and filter it with dropdowns built from CORE_FILTER_COLUMNS (AssociationType, Lender, Product, LoanStatus, State).
--   Every column is a readable merge field in letter templates: {{Clientname}}, {{NewRate}}, {{EffectiveDate}}.
--   Add a column here and it appears in the app; describe it with MS_Description and the app shows the description.
--
-- CONTRACT (names the app relies on; others are free)
--   LoanGUID  uniqueidentifier  owner GUID for dbo.sp_PublishSSRSDocs (email copy saved to the loan)
--   Loanid    varchar           loan number shown to users, used for "paste loan numbers"
--   Clientname, FirstName       recipient name
--   AssociationType             Borrower / Co-Borrower / Guarantor / Director / ... (filter)
--   Email                       recipient address (rows without one are skipped unless the user untick "only with email")
--
-- Values are formatted for letters here (dd/MM/yyyy dates, 2 dp rates, $ amounts) with CONVERT, not FORMAT() (compat 110).
--
-- TODO (Ramesh): replace the placeholder SELECTs below with the CORE loan -> client association joins.
--   The WHERE 1 = 0 keeps the views creatable and empty until then, so the app can be deployed first.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

CREATE OR ALTER VIEW dbo.vw_AMAL_COREMailing_LoanParty
AS
SELECT
    LoanGUID        = CAST(NULL AS UNIQUEIDENTIFIER),
    Loanid          = CAST(NULL AS VARCHAR(50)),
    Lender          = CAST(NULL AS NVARCHAR(200)),
    Product         = CAST(NULL AS NVARCHAR(200)),
    LoanStatus      = CAST(NULL AS NVARCHAR(50)),
    State           = CAST(NULL AS NVARCHAR(10)),
    ClientGUID      = CAST(NULL AS UNIQUEIDENTIFIER),
    Clientname      = CAST(NULL AS NVARCHAR(300)),
    FirstName       = CAST(NULL AS NVARCHAR(100)),
    AssociationType = CAST(NULL AS NVARCHAR(100)),
    Email           = CAST(NULL AS NVARCHAR(320)),
    Mobile          = CAST(NULL AS VARCHAR(20)),
    Balance         = CAST(NULL AS VARCHAR(30))     -- e.g. '$' + CONVERT(VARCHAR(30), CAST(x AS MONEY), 1)
WHERE 1 = 0;
GO

CREATE OR ALTER VIEW dbo.vw_AMAL_COREMailing_RateReview
AS
-- One row per loan party in the current rate review batch. Same contract plus the rate columns.
SELECT
    LoanGUID           = CAST(NULL AS UNIQUEIDENTIFIER),
    Loanid             = CAST(NULL AS VARCHAR(50)),
    Lender             = CAST(NULL AS NVARCHAR(200)),
    Product            = CAST(NULL AS NVARCHAR(200)),
    LoanStatus         = CAST(NULL AS NVARCHAR(50)),
    Clientname         = CAST(NULL AS NVARCHAR(300)),
    FirstName          = CAST(NULL AS NVARCHAR(100)),
    AssociationType    = CAST(NULL AS NVARCHAR(100)),
    Email              = CAST(NULL AS NVARCHAR(320)),
    CurrentRate        = CAST(NULL AS VARCHAR(20)),  -- CONVERT(VARCHAR(20), CAST(rate AS DECIMAL(9,2))) + '%'
    NewRate            = CAST(NULL AS VARCHAR(20)),
    RateChange         = CAST(NULL AS VARCHAR(20)),
    EffectiveDate      = CAST(NULL AS VARCHAR(10)),  -- CONVERT(VARCHAR(10), dt, 103) -> dd/MM/yyyy
    CurrentRepayment   = CAST(NULL AS VARCHAR(30)),
    NewRepayment       = CAST(NULL AS VARCHAR(30)),
    RepaymentFrequency = CAST(NULL AS NVARCHAR(30)),
    ReviewBatch        = CAST(NULL AS NVARCHAR(50))  -- filter on this to pick one review run
WHERE 1 = 0;
GO

-- Column descriptions shown in the app's merge-field picker (re-runnable)
DECLARE @Desc TABLE (ViewName SYSNAME, ColumnName SYSNAME, Description NVARCHAR(400));
INSERT INTO @Desc VALUES
 (N'vw_AMAL_COREMailing_LoanParty',  N'AssociationType', N'How the client is linked to the loan (Borrower, Guarantor, ...)'),
 (N'vw_AMAL_COREMailing_LoanParty',  N'Clientname',      N'Client full name'),
 (N'vw_AMAL_COREMailing_RateReview', N'NewRate',         N'New interest rate p.a., e.g. 6.49%'),
 (N'vw_AMAL_COREMailing_RateReview', N'EffectiveDate',   N'Date the new rate applies, dd/MM/yyyy'),
 (N'vw_AMAL_COREMailing_RateReview', N'NewRepayment',    N'Revised minimum repayment, e.g. $2,345.67');

DECLARE @V SYSNAME, @C SYSNAME, @D NVARCHAR(400);
-- Cursor justification: a handful of rows, and sp_add/updateextendedproperty takes one property per call
DECLARE d CURSOR LOCAL FAST_FORWARD FOR SELECT ViewName, ColumnName, Description FROM @Desc;
OPEN d; FETCH NEXT FROM d INTO @V, @C, @D;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF EXISTS (SELECT 1 FROM sys.extended_properties ep
               WHERE ep.major_id = OBJECT_ID(N'dbo.' + @V) AND ep.name = N'MS_Description'
                 AND ep.minor_id = COLUMNPROPERTY(OBJECT_ID(N'dbo.' + @V), @C, 'ColumnId'))
        EXEC sys.sp_updateextendedproperty @name = N'MS_Description', @value = @D, @level0type = N'SCHEMA', @level0name = N'dbo', @level1type = N'VIEW', @level1name = @V, @level2type = N'COLUMN', @level2name = @C;
    ELSE
        EXEC sys.sp_addextendedproperty    @name = N'MS_Description', @value = @D, @level0type = N'SCHEMA', @level0name = N'dbo', @level1type = N'VIEW', @level1name = @V, @level2type = N'COLUMN', @level2name = @C;
    FETCH NEXT FROM d INTO @V, @C, @D;
END
CLOSE d; DEALLOCATE d;
GO

-- Verification
--   SELECT TOP (20) * FROM dbo.vw_AMAL_COREMailing_LoanParty;
--   SELECT AssociationType, COUNT(*) FROM dbo.vw_AMAL_COREMailing_LoanParty GROUP BY AssociationType;
--   SELECT ReviewBatch, COUNT(*) FROM dbo.vw_AMAL_COREMailing_RateReview GROUP BY ReviewBatch;
-- Dependent apps: read-only views; nothing in xChange v6/v8, LIXI, EOD or reports uses them.
