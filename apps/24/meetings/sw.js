// Set the version with: node tools/release.mjs <version> (it also updates the footer in index.html).
// HTML, CSS, JS, and manifest edits are also checked when the app opens online.
const VERSION='1.5.0';
const PREFIX='24-cyan-violet-'+encodeURIComponent(self.registration.scope)+'-';
const CACHE=PREFIX+VERSION;
const CORE=['./','./index.html','./style.css','./app.js','./schedule.js','./storage.js','./manifest.webmanifest'];
const STATIC=[
 './favicon.ico?v=concept-a',
 './icons/favicon-16.png?v=concept-a','./icons/favicon-32.png?v=concept-a',
 './icons/apple-touch-icon.png?v=concept-a',
 './icons/icon-any-192.png?v=concept-a','./icons/icon-any-512.png?v=concept-a',
 './icons/icon-maskable-192.png?v=concept-a','./icons/icon-maskable-512.png?v=concept-a',
 './schedule-scan.png','./share-qr.png'
];

// Safari won't open a page from a saved response that came through a redirect (some hosts
// redirect index.html to /), so store a plain copy of anything that was redirected.
async function clean(res){
 if(!res.redirected)return res;
 return new Response(await res.blob(),{status:res.status,statusText:res.statusText,headers:res.headers});
}
async function fetchClean(url,cacheMode){const res=await fetch(url,{cache:cacheMode});if(!res.ok)throw Error(url);return clean(res);}
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 const all=[...CORE,...STATIC],responses=await Promise.all(all.map(u=>fetchClean(u,'reload')));
 await Promise.all(responses.map((res,i)=>cache.put(all[i],res)));
})()));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));

// Download every core file; replace the saved copy only if all succeed and something changed,
// so the app never runs with a mix of old and new files.
async function refresh(){
 const cache=await caches.open(CACHE);
 const fresh=await Promise.all(CORE.map(async url=>[url,await fetchClean(url,'no-cache')]));
 let changed=false;
 for(const [url,res] of fresh){const old=await cache.match(url);if(!old||await old.text()!==await res.clone().text()){changed=true;break;}}
 if(!changed)return false;
 await Promise.all(fresh.map(([url,res])=>cache.put(url,res)));
 return true;
}
self.addEventListener('message',event=>{
 if(event.data==='SKIP_WAITING')self.skipWaiting();
 if(event.data==='CHECK_FOR_UPDATES')event.waitUntil(refresh().then(changed=>{if(changed)event.source?.postMessage('APP_UPDATED');}).catch(()=>{}));
});

// Cache first: opens instantly, even on weak Wi-Fi or offline.
self.addEventListener('fetch',event=>{
 const req=event.request;
 const url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==self.location.origin)return;
 const scopePath=new URL(self.registration.scope).pathname;
 const appNavigation=req.mode==='navigate'&&(url.pathname===scopePath||url.pathname===scopePath+'index.html');
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  const hit=await cache.match(req,{ignoreSearch:appNavigation})||(appNavigation?await cache.match('./index.html'):undefined);
  return hit||fetch(req);
 })());
});
