@echo off
rem Builds the Android debug APK on this PC.
rem - Uses Java 17 (Gradle 8.2 can't run on the system's Java 25).
rem - Uses short 8.3 paths because the user folder contains a space.
rem - jdk.net.unixdomain.tmpdir avoids Java's "Unable to establish loopback connection" on this machine.
setlocal
set "JAVA_HOME=C:\Program Files\Microsoft\jdk-17.0.21.103-hotspot"
set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
if not exist "C:\ProgramData\bord-gradle-tmp" mkdir "C:\ProgramData\bord-gradle-tmp"
set "JAVA_TOOL_OPTIONS=-Djdk.net.unixdomain.tmpdir=C:\ProgramData\bord-gradle-tmp"
for %%I in ("%~dp0..") do set "ROOT=%%~sI"
cd /d "%ROOT%" || exit /b 1
call npx vite build || exit /b 1
call npx cap sync android || exit /b 1
cd /d "%ROOT%\android" || exit /b 1
call .\gradlew.bat assembleDebug --no-daemon || exit /b 1
echo.
echo APK: %ROOT%\android\app\build\outputs\apk\debug\app-debug.apk
