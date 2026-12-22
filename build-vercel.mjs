// Only browser assets belong in the public directory. Keep the local version unchanged.
import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
mkdirSync('public', { recursive: true })
for (const file of ['style.css', 'app.js', 'icon.svg', 'stadium.webp', 'manifest.webmanifest', 'sw.js']) {
  copyFileSync('web/' + file, 'public/' + file)
}
const index = readFileSync('web/index.html', 'utf8')
if (!index.includes('<body>')) throw new Error('Missing match centre body')
writeFileSync('public/index.html', index.replace('<body>', '<body data-hosted>'))
