// Gera o APK release (motor de áudio nativo) e copia para ./geofone.apk
import { execSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'

const run = (cmd, cwd = '.') => execSync(cmd, { stdio: 'inherit', cwd })
run('npx vite build')
run('npx cap sync android')
run(process.platform === 'win32' ? '.\\gradlew.bat assembleRelease' : './gradlew assembleRelease', 'android')
copyFileSync('android/app/build/outputs/apk/release/app-release.apk', 'geofone.apk')
console.log('APK pronto: geofone.apk')
