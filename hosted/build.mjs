// Reconstruct the deployed module using the same assets as the Python server.
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs'
const assets={}
const types={
  'index.html':'text/html; charset=utf-8','style.css':'text/css','app.js':'application/javascript',
  'stadium.webp':'image/webp','icon.svg':'image/svg+xml','manifest.webmanifest':'application/manifest+json'
}
for(const [name,type] of Object.entries(types)){
  const bytes=readFileSync('../web/'+name)
  const value=name==='stadium.webp'?bytes.toString('base64'):bytes.toString('utf8').replace('<body>','<body data-hosted>')
  assets[name==='index.html'?'/':'/'+name]=[type,value]
}
mkdirSync('dist',{recursive:true})
writeFileSync('dist/index.mjs',readFileSync('worker.mjs','utf8')+'const assets='+JSON.stringify(assets)+'\n')
