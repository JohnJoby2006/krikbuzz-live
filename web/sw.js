const version='krik-live-3'
const assets=['/','/app.js','/style.css','/stadium.webp','/icon.svg','/manifest.webmanifest']
self.oninstall=e=>e.waitUntil(caches.open(version).then(c=>c.addAll(assets)).then(()=>self.skipWaiting()))
self.onactivate=e=>e.waitUntil((async()=>{
  for(const k of await caches.keys()) if(k.startsWith('krik-')&&k!==version)await caches.delete(k)
  await self.clients.claim()
})())
self.onfetch=e=>{
  const url=new URL(e.request.url)
  if(url.origin!==self.location.origin || !assets.includes(url.pathname))return
  e.respondWith(fetch(e.request).catch(()=>caches.match(url.pathname)))
}
