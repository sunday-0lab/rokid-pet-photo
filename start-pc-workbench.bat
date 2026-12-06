@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 PET ATELIER 电脑端建档与时光明信片服务 (默认端口 8788)...
echo 启动后请在浏览器打开 http://localhost:8788
node companion-web\server.js
pause
