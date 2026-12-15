-- AIT-TBC | sp_AMAL_CORE_COREMailing_ValidateUser, AMAL_COREMailing_LoginAudit | Ramesh Konda | 2026-12-15 | Checks a CORE user's Web Reports ticket for COREMailing sign-in
-- Change log:
--   2026-12-15 RK AIT-TBC Initial version
--
-- COREMailing opens from CORE (Processing Centre > Web Reports) as /sso?login=<SMR_Login_ID>&ticket=<SMR_AuthCode>.
-- This proc accepts the user only if the ticket matches SMR_AuthCode, was issued within @MaxAgeMinutes
-- (SMR_TicketIssuedUTC), the user is not disabled and not locked out. It never reads or returns SMR_Password.
-- Every attempt is written to AMAL_COREMailing_LoginAudit.
--
-- TODO (Ramesh): confirm CORE refreshes SMR_AuthCode / SMR_TicketIssuedUTC at login and can put them in the Web
--   Reports URL. If it can't, we need another hand-off (see docs/COREMailing.md, "Sign-in options").
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID(N'dbo.AMAL_COREMailing_LoginAudit', N'U') IS NULL
CREATE TABLE dbo.AMAL_COREMailing_LoginAudit
(
    AuditID      BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AMAL_COREMailing_LoginAudit PRIMARY KEY CLUSTERED,
    LoginID      NVARCHAR(100) NOT NULL,
    SMR_ID       VARCHAR(40)   NULL,
    Result       NVARCHAR(100) NOT NULL,
    ClientIP     NVARCHAR(64)  NULL,
    AttemptUTC   DATETIME2(0)  NOT NULL CONSTRAINT DF_AMAL_COREMailing_LoginAudit_At DEFAULT SYSUTCDATETIME()
);
GO

CREATE OR ALTER PROCEDURE dbo.sp_AMAL_CORE_COREMailing_ValidateUser
    @LoginID          NVARCHAR(100),
    @Ticket           NVARCHAR(256),
    @MaxAgeMinutes    INT          = 10,
    @ClientIP         NVARCHAR(64) = NULL,
    @LockoutMinutes   INT          = 30
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @SMR_ID VARCHAR(40), @Result NVARCHAR(100) = N'OK',
            @Disabled BIT, @LockoutTime DATETIME, @AuthCode NVARCHAR(256), @Issued DATETIME,
            @Name NVARCHAR(300), @Email NVARCHAR(320);

    -- Only the columns needed for the decision; SMR_Password is deliberately not selected
    SELECT TOP (1)
        @SMR_ID      = CAST(SMR_ID AS VARCHAR(40)),
        @Disabled    = ISNULL(SMR_IsDisabled, 0),
        @LockoutTime = SMR_LastLockoutTime,
        @AuthCode    = CAST(SMR_AuthCode AS NVARCHAR(256)),
        @Issued      = SMR_TicketIssuedUTC,
        @Name        = CAST(SMR_Title AS NVARCHAR(300)),
        @Email       = CAST(SMR_EmailAddress AS NVARCHAR(320))
    FROM dbo.iO_Security_MasterReference
    WHERE SMR_Login_ID = @LoginID;

    IF @SMR_ID IS NULL                                       SET @Result = N'Unknown login';
    ELSE IF @Disabled = 1                                    SET @Result = N'Disabled';
    ELSE IF @LockoutTime > DATEADD(MINUTE, -@LockoutMinutes, GETDATE()) SET @Result = N'Locked out';
    ELSE IF ISNULL(@Ticket, N'') = N'' OR ISNULL(@AuthCode, N'') = N'' OR @AuthCode <> @Ticket
                                                             SET @Result = N'Ticket mismatch';
    ELSE IF @Issued IS NULL OR @Issued < DATEADD(MINUTE, -@MaxAgeMinutes, GETUTCDATE())
                                                             SET @Result = N'Ticket expired';

    INSERT INTO dbo.AMAL_COREMailing_LoginAudit (LoginID, SMR_ID, Result, ClientIP)
    VALUES (LEFT(@LoginID, 100), @SMR_ID, @Result, @ClientIP);

    IF @Result = N'OK'
        SELECT Result = @Result, SMR_ID = @SMR_ID, LoginID = @LoginID, DisplayName = ISNULL(NULLIF(@Name, N''), @LoginID), Email = @Email;
    ELSE
        SELECT Result = @Result, SMR_ID = CAST(NULL AS VARCHAR(40)), LoginID = @LoginID, DisplayName = CAST(NULL AS NVARCHAR(300)), Email = CAST(NULL AS NVARCHAR(320));
END
GO

-- Verification (UAT)
--   SELECT SMR_Login_ID, SMR_AuthCode, SMR_TicketIssuedUTC, SMR_IsDisabled, SMR_LastLockoutTime FROM dbo.iO_Security_MasterReference WHERE SMR_Login_ID = N'<you>';
--   EXEC dbo.sp_AMAL_CORE_COREMailing_ValidateUser @LoginID = N'<you>', @Ticket = N'<SMR_AuthCode value>', @MaxAgeMinutes = 600;
--   SELECT TOP (20) * FROM dbo.AMAL_COREMailing_LoginAudit ORDER BY AuditID DESC;
-- Dependent apps: reads iO_Security_MasterReference only; no ARMNet objects are changed.
