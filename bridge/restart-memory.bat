@echo off
title 重启记忆服务
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restart-memory.ps1"
