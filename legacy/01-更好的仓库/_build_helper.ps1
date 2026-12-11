#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$Cwd,
    [string[]]$Cmd
)
Set-Location -LiteralPath $Cwd
& $Cmd[0] @Cmd[1..($Cmd.Length-1)]
exit $LASTEXITCODE
