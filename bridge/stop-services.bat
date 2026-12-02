@echo off
title 关掉姐妹俩的后台
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-services.ps1"
