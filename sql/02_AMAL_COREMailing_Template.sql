-- AIT-TBC | AMAL_COREMailing_Template, _TemplateVersion, _FieldMap, sp_AMAL_CORE_COREMailing_TemplateSave | Ramesh Konda | 2026-12-15 | Versioned email letter templates stored in CORE
-- Change log:
--   2026-12-15 RK AIT-TBC Initial version
--
-- Replaces CORE's Word (.doc) letters in iO_Control_DocumentMaster for email. Each save adds a version; old versions
-- are never changed, so every sent email can be traced to its exact wording. Used when COREMAILING_TEMPLATE_STORE=core.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID(N'dbo.AMAL_COREMailing_Template', N'U') IS NULL
CREATE TABLE dbo.AMAL_COREMailing_Template
(
    TemplateID      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AMAL_COREMailing_Template PRIMARY KEY CLUSTERED,
    TemplateGUID    UNIQUEIDENTIFIER  NOT NULL CONSTRAINT DF_AMAL_COREMailing_Template_GUID DEFAULT NEWID(),
    Name            NVARCHAR(200)     NOT NULL,
    Category        NVARCHAR(100)     NOT NULL CONSTRAINT DF_AMAL_COREMailing_Template_Category DEFAULT N'Ad hoc',
    DataSource      NVARCHAR(100)     NULL,      -- key from CORE_DATA_SOURCES, e.g. RateReview
    Status          NVARCHAR(20)      NOT NULL CONSTRAINT DF_AMAL_COREMailing_Template_Status DEFAULT N'Draft'
                    CONSTRAINT CK_AMAL_COREMailing_Template_Status CHECK (Status IN (N'Draft', N'Active', N'Retired')),
    CurrentVersion  INT               NOT NULL CONSTRAINT DF_AMAL_COREMailing_Template_Version DEFAULT 0,
    SourceXDT_ID    VARCHAR(40)       NULL,      -- iO_Control_DocumentMaster.XDT_ID it was converted from, if any
    CreatedBy       NVARCHAR(255)     NOT NULL,
    CreatedAtUTC    DATETIME2(0)      NOT NULL CONSTRAINT DF_AMAL_COREMailing_Template_Created DEFAULT SYSUTCDATETIME(),
    UpdatedBy       NVARCHAR(255)     NULL,
    UpdatedAtUTC    DATETIME2(0)      NULL,
    CONSTRAINT UQ_AMAL_COREMailing_Template_GUID UNIQUE (TemplateGUID)
);
GO

IF OBJECT_ID(N'dbo.AMAL_COREMailing_TemplateVersion', N'U') IS NULL
CREATE TABLE dbo.AMAL_COREMailing_TemplateVersion
(
    TemplateID       INT            NOT NULL CONSTRAINT FK_AMAL_COREMailing_TemplateVersion_Template REFERENCES dbo.AMAL_COREMailing_Template (TemplateID),
    VersionNo        INT            NOT NULL,
    Subject          NVARCHAR(500)  NOT NULL,
    BodyHtml         NVARCHAR(MAX)  NOT NULL,
    DesignTemplateID NVARCHAR(100)  NULL,       -- Admin design (header/footer/CSS) id
    ChangeNote       NVARCHAR(500)  NULL,
    CreatedBy        NVARCHAR(255)  NOT NULL,
    CreatedAtUTC     DATETIME2(0)   NOT NULL CONSTRAINT DF_AMAL_COREMailing_TemplateVersion_Created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_AMAL_COREMailing_TemplateVersion PRIMARY KEY CLUSTERED (TemplateID, VersionNo)
);
GO

-- ARMNet field code -> readable merge name. Used only when converting an old CORE letter, so @Field(688) becomes
-- {{Loanid}}. Templates themselves never contain field codes.
IF OBJECT_ID(N'dbo.AMAL_COREMailing_FieldMap', N'U') IS NULL
CREATE TABLE dbo.AMAL_COREMailing_FieldMap
(
    FieldCode    INT            NOT NULL CONSTRAINT PK_AMAL_COREMailing_FieldMap PRIMARY KEY CLUSTERED,
    MergeName    NVARCHAR(100)  NOT NULL,       -- must be a column of a COREMailing data source view
    Description  NVARCHAR(400)  NULL
);
GO

CREATE OR ALTER PROCEDURE dbo.sp_AMAL_CORE_COREMailing_TemplateSave
    @TemplateGUID     UNIQUEIDENTIFIER = NULL,   -- NULL = new template
    @Name             NVARCHAR(200),
    @Category         NVARCHAR(100)    = N'Ad hoc',
    @DataSource       NVARCHAR(100)    = NULL,
    @Subject          NVARCHAR(500),
    @BodyHtml         NVARCHAR(MAX),
    @DesignTemplateID NVARCHAR(100)    = NULL,
    @ChangeNote       NVARCHAR(500)    = NULL,
    @User             NVARCHAR(255),
    @SourceXDT_ID     VARCHAR(40)      = NULL
AS
BEGIN
    SET NOCOUNT ON; SET XACT_ABORT ON;

    IF LTRIM(RTRIM(ISNULL(@Subject, N''))) = N'' OR LTRIM(RTRIM(ISNULL(@BodyHtml, N''))) = N''
        THROW 50001, 'AIT-TBC: Subject and body are required.', 1;

    DECLARE @TemplateID INT, @Version INT;

    BEGIN TRAN;
        IF @TemplateGUID IS NULL
        BEGIN
            SET @TemplateGUID = NEWID();
            INSERT INTO dbo.AMAL_COREMailing_Template (TemplateGUID, Name, Category, DataSource, SourceXDT_ID, CreatedBy)
            VALUES (@TemplateGUID, @Name, ISNULL(@Category, N'Ad hoc'), @DataSource, @SourceXDT_ID, @User);
        END

        -- UPDLOCK: two people saving the same template at once get consecutive version numbers
        SELECT @TemplateID = TemplateID, @Version = CurrentVersion + 1
        FROM dbo.AMAL_COREMailing_Template WITH (UPDLOCK, HOLDLOCK)
        WHERE TemplateGUID = @TemplateGUID;

        IF @TemplateID IS NULL
            THROW 50002, 'AIT-TBC: Template not found.', 1;

        INSERT INTO dbo.AMAL_COREMailing_TemplateVersion (TemplateID, VersionNo, Subject, BodyHtml, DesignTemplateID, ChangeNote, CreatedBy)
        VALUES (@TemplateID, @Version, @Subject, @BodyHtml, @DesignTemplateID, @ChangeNote, @User);

        UPDATE dbo.AMAL_COREMailing_Template
        SET Name = @Name, Category = ISNULL(@Category, Category), DataSource = @DataSource,
            CurrentVersion = @Version, UpdatedBy = @User, UpdatedAtUTC = SYSUTCDATETIME()
        WHERE TemplateID = @TemplateID;
    COMMIT;

    SELECT TemplateGUID = @TemplateGUID, VersionNo = @Version;
END
GO

-- Verification
--   EXEC dbo.sp_AMAL_CORE_COREMailing_TemplateSave @Name = N'Test', @Subject = N'Hi {{FirstName}}', @BodyHtml = N'<p>Dear {{Clientname}}</p>', @User = N'test';
--   SELECT t.Name, t.Status, v.VersionNo, v.Subject FROM dbo.AMAL_COREMailing_Template t JOIN dbo.AMAL_COREMailing_TemplateVersion v ON v.TemplateID = t.TemplateID;
--   Clean up: DELETE v FROM dbo.AMAL_COREMailing_TemplateVersion v JOIN dbo.AMAL_COREMailing_Template t ON t.TemplateID = v.TemplateID WHERE t.Name = N'Test';
--             DELETE FROM dbo.AMAL_COREMailing_Template WHERE Name = N'Test';
-- Dependent apps: new AMAL_ tables only; no ARMNet objects are changed.
