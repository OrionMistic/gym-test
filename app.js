'use strict';
const $=id=>document.getElementById(id);
let w=135,r=8,db,lock=null,ready=false,persisted=null,dbOk=null;
const standalone=()=>navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
function li(a,b,c){const e=document.createElement('li'),x=document.createElement('span'),y=document.createElement('span');x.textContent=a;y.textContent=b;if(c)y.className=c;e.append(x,y);return e}
function checks(){$('checks').replaceChildren(
 li('Opened from Home Screen',standalone()?'Yes':'Not yet',standalone()?'ok':'wait'),
 li('Ready offline',ready?'Yes':'Not yet',ready?'ok':'wait'),
 li('Connection',navigator.onLine?'Online':'Offline',navigator.onLine?'wait':'ok'),
 li('Saving works',dbOk===null?'Checking':dbOk?'Yes':'No',dbOk===null?'wait':dbOk?'ok':'no'),
 li('Protected storage',persisted===null?'Checking':persisted?'Yes':'Not granted',persisted?'ok':'wait'))}
function open_(){return new Promise((ok,no)=>{const q=indexedDB.open('gym-test',1);q.onupgradeneeded=()=>q.result.createObjectStore('sets',{keyPath:'id',autoIncrement:true});q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)})}
function add(s){return new Promise((ok,no)=>{const t=db.transaction('sets','readwrite');t.objectStore('sets').add(s);t.oncomplete=ok;t.onerror=t.onabort=()=>no(t.error)})}
function all(){return new Promise((ok,no)=>{const q=db.transaction('sets').objectStore('sets').getAll();q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)})}
async function list(){const a=await all();$('n').textContent=a.length;$('sets').replaceChildren(...a.slice(-8).reverse().map(s=>li(`${s.w} lb × ${s.r}`,new Date(s.t).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+(s.off?' · offline':''))))}
function show(){$('w').textContent=w+' lb';$('r').textContent=r+' reps'}
const say=t=>$('msg').textContent=t;
$('wm').onclick=()=>{w=Math.max(0,w-5);show()};$('wp').onclick=()=>{w+=5;show()};
$('rm').onclick=()=>{r=Math.max(0,r-1);show()};$('rp').onclick=()=>{r++;show()};
$('log').onclick=async()=>{try{await add({w,r,t:Date.now(),off:!navigator.onLine});await list();say(`Saved ${w} lb × ${r}`);if(navigator.storage&&navigator.storage.persist){persisted=await navigator.storage.persist();checks()}}catch(e){dbOk=false;checks();say('Could not save: '+(e&&e.message||e))}};
async function wake(){try{lock=await navigator.wakeLock.request('screen');$('wake').textContent='Screen stays on';lock.onrelease=()=>{lock=null;$('wake').textContent='Keep screen on'}}catch(e){say('Keep screen on is not available here.')}}
$('wake').onclick=()=>lock?lock.release():wake();
$('health').onclick=()=>{location.href='shortcuts://run-shortcut?name='+encodeURIComponent('Gym Test Weight')+'&input=text&text=168'};
$('backup').onclick=async()=>{try{const f=new File([JSON.stringify(await all(),null,1)],'gym-test-backup.json',{type:'application/json'});if(navigator.canShare&&navigator.canShare({files:[f]}))await navigator.share({files:[f]});else{const a=document.createElement('a');a.href=URL.createObjectURL(f);a.download=f.name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}}catch(e){if(e.name!=='AbortError')say('Backup failed: '+e.message)}};
addEventListener('online',checks);addEventListener('offline',checks);show();checks();
(async()=>{try{db=await open_();dbOk=true;await list()}catch(e){dbOk=false}
 try{persisted=navigator.storage&&navigator.storage.persisted?await navigator.storage.persisted():false}catch(e){persisted=false}checks();
 if('serviceWorker'in navigator)try{await navigator.serviceWorker.register('sw.js');await navigator.serviceWorker.ready;ready=true;checks()}catch(e){say('Offline setup failed: '+e.message)}})();
