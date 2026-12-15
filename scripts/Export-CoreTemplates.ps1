# AIT-TBC | Export-CoreTemplates.ps1 | Ramesh Konda | 2026-12-15 | Saves CORE Word letter templates (iO_Control_DocumentMaster) as .docx for import into COREMailing
# Change log:
#   2026-12-15 RK AIT-TBC Initial version
<#
.SYNOPSIS
  Exports CORE's Word letter templates to .docx so they can be imported in COREMailing (Admin > Letter templates > Import .docx).

.DESCRIPTION
  CORE keeps letters as Word 97 .doc in dbo.iO_Control_DocumentMaster.XDT_Base64Data (XDT_Type 10 = Word template).
  This script reads the rows that match -NameLike, writes each .doc, and has Word (installed on this PC) save it as .docx.
  Read-only against CORE. Re-running overwrites the files in -OutDir, nothing else.
  Field codes such as @Field(688) stay in the text; COREMailing turns them into readable merge names on import
  using config/fieldmap.json (or dbo.AMAL_COREMailing_FieldMap) and lists any it can't map.

.EXAMPLE
  .\scripts\Export-CoreTemplates.ps1 -Server SQL-TEST-01 -Database ARMnet_Test03_Main -NameLike '%Rate%' -OutDir .\core-templates
#>
#Requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string] $Server,
    [Parameter(Mandatory)][string] $Database,
    [string] $NameLike = '%',
    [string] $OutDir = (Join-Path $PSScriptRoot '..\core-templates'),
    [switch] $KeepDoc
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$log = Join-Path $PSScriptRoot ("Export-CoreTemplates_{0:yyyyMMdd_HHmmss}.log" -f (Get-Date))
Start-Transcript -Path $log | Out-Null

try {
    if ("$Server $Database" -match 'prod') {
        Write-Warning "$Server/$Database looks like production. This script only reads, but prefer UAT."
    }
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
    $OutDir = (Resolve-Path $OutDir).Path

    # Integrated security; parameterised so -NameLike can't change the statement
    $conn = New-Object System.Data.SqlClient.SqlConnection "Server=$Server;Database=$Database;Integrated Security=SSPI;TrustServerCertificate=True;Enlist=false"
    $cmd = $conn.CreateCommand()
    $cmd.CommandText = @'
SELECT CAST(XDT_ID AS VARCHAR(40)) AS XDT_ID, XDT_Detail, XDT_Base64Data
FROM dbo.iO_Control_DocumentMaster
WHERE XDT_Type = 10 AND XDT_Extension = 'doc'
  AND XDT_Base64Data IS NOT NULL AND DATALENGTH(XDT_Base64Data) > 0
  AND XDT_Detail LIKE @NameLike
ORDER BY XDT_Detail;
'@
    [void]$cmd.Parameters.AddWithValue('@NameLike', $NameLike)
    $cmd.CommandTimeout = 120
    $conn.Open()
    $rows = New-Object System.Data.DataTable
    $rows.Load($cmd.ExecuteReader())
    $conn.Close()
    Write-Host "$($rows.Rows.Count) Word template(s) match '$NameLike'."
    if ($rows.Rows.Count -eq 0) { return }

    $word = New-Object -ComObject Word.Application
    $word.Visible = $false
    $word.DisplayAlerts = 0
    $wdFormatXMLDocument = 12
    $done = 0; $failed = 0
    try {
        foreach ($r in $rows.Rows) {
            # "GLS\GLS\Rate Change Confirmation Letter PI (Greater Lending) 903919" -> safe file name
            $name = ($r.XDT_Detail -replace '[\\/:*?"<>|]+', '_').Trim()
            $doc  = Join-Path $OutDir "$name.doc"
            $docx = Join-Path $OutDir "$name.docx"
            if (-not $PSCmdlet.ShouldProcess($docx, 'Export')) { continue }
            try {
                [IO.File]::WriteAllBytes($doc, [Convert]::FromBase64String([string]$r.XDT_Base64Data))
                $d = $word.Documents.Open($doc, $false, $true)   # ConfirmConversions = false, ReadOnly = true
                $d.SaveAs2($docx, $wdFormatXMLDocument)
                $d.Close($false)
                if (-not $KeepDoc) { Remove-Item $doc -Force }
                $done++
                Write-Host "ok   $name.docx  (XDT_ID $($r.XDT_ID))"
            } catch {
                $failed++
                Write-Warning "FAIL $name : $($_.Exception.Message)"
            }
        }
    } finally {
        $word.Quit()
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word)
    }
    Write-Host "Exported $done, failed $failed. Files in $OutDir"
} finally {
    Stop-Transcript | Out-Null
}
