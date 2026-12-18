@echo off
rem Run by `lingling update`: install the newest lingling, then re-apply the
rem local patches (IPv6 resolver, shared tunnel, adopt live tunnel).
set "PY=python"
where py >nul 2>nul && set "PY=py -3"
%PY% -m pip install --upgrade lingling
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0lingling-patch.ps1"
