@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
echo 此模式允许同网设备使用店主码登录后台。请仅在可信的门店专用网络使用。
echo 手机打开本窗口列出的同网店主地址，再输入店主码。
echo 拍照结束后关闭此服务窗口，平时用 Start.cmd 或 Start-LAN.cmd。
choice /C YN /N /M "确认启用同网店主登录？按 Y 启动，按 N 返回。"
if errorlevel 2 exit /b 0
if errorlevel 1 call Start.cmd --lan --remote-owner %*
endlocal
