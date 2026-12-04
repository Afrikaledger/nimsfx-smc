// SMC rules engine. Candles: {t,o,h,l,c}, oldest first, CLOSED candles only.
const STEP={'15min':9e5,'1h':36e5,'4h':144e5};
function swings(c,n=2){const hi=[],lo=[];for(let i=n;i<c.length-n;i++){let H=true,L=true;for(let k=1;k<=n;k++){if(!(c[i].h>c[i-k].h&&c[i].h>=c[i+k].h))H=false;if(!(c[i].l<c[i-k].l&&c[i].l<=c[i+k].l))L=false;}if(H)hi.push({i,p:c[i].h,k:i+n});if(L)lo.push({i,p:c[i].l,k:i+n});}return{hi,lo};}
// bias = direction of the latest close beyond a confirmed swing (break of structure)
function bias(c){const s=swings(c);let d=0,uh=new Set(),ul=new Set();for(let i=0;i<c.length;i++){for(const x of s.hi)if(x.k<i&&!uh.has(x.i)&&c[i].c>x.p){d=1;uh.add(x.i);}for(const x of s.lo)if(x.k<i&&!ul.has(x.i)&&c[i].c<x.p){d=-1;ul.add(x.i);}}return d;}
function atr(c,end,n=14){let s=0,m=0;for(let i=Math.max(1,end-n);i<end;i++){s+=Math.max(c[i].h-c[i].l,Math.abs(c[i].h-c[i-1].c),Math.abs(c[i].l-c[i-1].c));m++;}return m?s/m:0;}
const flip=c=>c.map(x=>({t:x.t,o:-x.o,h:-x.l,l:-x.h,c:-x.c}));
// long-side setup finder (shorts are found on mirrored prices)
function findLong(c,minRR){const s=swings(c),N=c.length;let best={stage:0};
 const up=(o)=>{if(o.stage>best.stage)best=o;};
 for(let j=N-1;j>=Math.max(20,N-32);j--){
  const L=s.lo.filter(x=>x.k<j&&c[j].l<x.p&&c[j].c>x.p&&c.slice(x.i+1,j).every(b=>b.l>=x.p)).pop();if(!L)continue;
  const ext=c[j].l;up({stage:1,swept:L.p});
  const H=s.hi.filter(x=>x.k<=j&&x.i<j).pop();if(!H)continue;
  let m=-1;for(let i=j+1;i<Math.min(N,j+13);i++){if(c[i].l<ext)break;if(c[i].c>H.p){m=i;break;}}if(m<0)continue;up({stage:2,swept:L.p,mss:H.p});
  let g=null;for(let i=Math.max(j+2,2);i<=Math.min(N-1,m+1);i++){const mid=c[i-1];if(c[i].l>c[i-2].h&&mid.c-mid.o>1.2*atr(c,i-1))g={i,bot:c[i-2].h,top:c[i].l};}
  if(!g)continue;up({stage:3,swept:L.p,mss:H.p,fvg:g});
  const entry=(g.top+g.bot)/2,a=atr(c,N),stop=ext-0.1*a,risk=entry-stop;
  const tg=s.hi.filter(x=>x.p>=entry+minRR*risk&&c.slice(x.i+1).every(b=>b.h<x.p)).map(x=>x.p).sort((p,q)=>p-q)[0];
  if(tg===undefined)continue;
  const after=c.slice(Math.max(g.i,m)+1);
  if(after.some(b=>b.l<=entry))continue; // already tapped or invalidated: never re-issue
  if(after.some(b=>b.h>=tg))continue;
  return{stage:4,swept:L.p,mss:H.p,fvg:g,entry,stop,target:tg,rr:(tg-entry)/risk,age:N-1-j};
 }
 return best;}
function analyse(m15,h1,h4,minRR=2){
 if(m15.length<60||h1.length<20||h4.length<20)return{signal:'WAIT',reason:'Not enough candles (need 60+ on 15M and 20+ on 1H and 4H).',checks:[]};
 const b4=bias(h4),b1=bias(h1),dir=b4===b1?b4:0,nm=d=>d>0?'bullish':d<0?'bearish':'unclear';
 let r={stage:0};if(dir){r=findLong(dir>0?m15:flip(m15),minRR);if(dir<0){for(const k of['swept','mss','entry','stop','target'])if(r[k]!==undefined)r[k]=-r[k];if(r.fvg)r.fvg={i:r.fvg.i,bot:-r.fvg.top,top:-r.fvg.bot};}}
 const checks=[['4H structure: '+nm(b4),b4!==0],['1H structure: '+nm(b1)+(dir?' (aligned)':''),!!dir],['15M liquidity sweep',r.stage>=1],['Market structure shift',r.stage>=2],['Displacement leaving a fair value gap',r.stage>=3],['Untapped entry with '+minRR+'R+ to opposing liquidity',r.stage>=4]];
 if(r.stage<4)return{signal:'WAIT',reason:!dir?'4H and 1H do not agree.':'Waiting for: '+checks.find(x=>!x[1])[0]+'.',checks,levels:r};
 return{signal:dir>0?'BUY LIMIT':'SELL LIMIT',reason:'All rules met. Setup is '+r.age+' candles old.',checks,levels:r};}
function resample(c,ms){const o=[];for(const x of c){const t=Math.floor(x.t/ms)*ms,l=o[o.length-1];if(l&&l.t===t){l.h=Math.max(l.h,x.h);l.l=Math.min(l.l,x.l);l.c=x.c;l.n++;}else o.push({t,o:x.o,h:x.h,l:x.l,c:x.c,n:1});}const last=c[c.length-1];if(o.length&&last&&o[o.length-1].t+ms>last.t+9e5)o.pop();return o;}
function parseCSV(s){const out=[];for(const line of s.trim().split(/\n/)){const f=line.trim().split(/[,;\t]/);if(f.length<5)continue;let d=f[0],k=1;if(/^\d{1,2}:\d{2}/.test(f[1])){d+=' '+f[1];k=2;}d=d.replace(/^(\d{4})\.(\d\d)\.(\d\d)/,'$1-$2-$3').replace(' ','T');if(!/Z|[+-]\d\d:\d\d$/.test(d)&&d.includes('T'))d+='Z';const t=Date.parse(d),v=f.slice(k,k+4).map(Number);if(isNaN(t)||v.some(n=>!isFinite(n)))continue;out.push({t,o:v[0],h:v[1],l:v[2],c:v[3]});}return out.sort((a,b)=>a.t-b.t);}

// ---- alert runner ----
const fs=require('fs');
const KEY=process.env.TD_KEY,TOPIC=process.env.NTFY_TOPIC,TEST=process.env.TEST==='true';
const SYMBOLS=['XAU/USD'];
async function get(sym,iv){const r=await fetch('https://api.twelvedata.com/time_series?symbol='+encodeURIComponent(sym)+'&interval='+iv+'&outputsize=300&timezone=UTC&apikey='+encodeURIComponent(KEY));const j=await r.json();if(!j.values)throw new Error(j.message||'No data');return j.values.map(v=>({t:Date.parse(v.datetime.replace(' ','T')+'Z'),o:+v.open,h:+v.high,l:+v.low,c:+v.close})).reverse();}
async function push(title,msg){const r=await fetch('https://ntfy.sh/'+encodeURIComponent(TOPIC),{method:'POST',headers:{Title:title,Priority:'high'},body:msg});if(!r.ok)throw new Error('ntfy error '+r.status);}
(async()=>{if(!KEY||!TOPIC)throw new Error('Add the TD_KEY and NTFY_TOPIC secrets');
let state={};try{state=JSON.parse(fs.readFileSync('state.json'))}catch(e){}
const status=[];
for(const s of SYMBOLS){const raw=await get(s,'15min'),h1=await get(s,'1h'),h4=await get(s,'4h');
const done=(c,iv)=>c.filter(x=>x.t+STEP[iv]<=Date.now()),last=raw[raw.length-1];
if(Date.now()-last.t>36e5){status.push(s+': data not current');continue;}
const r=analyse(done(raw,'15min'),done(h1,'1h'),done(h4,'4h')),L=r.levels||{};let text=r.signal;
if(r.signal!=='WAIT'){const buy=r.signal[0]==='B';
if(buy?last.l<=L.entry:last.h>=L.entry)text='WAIT';
else{const d=s==='EUR/USD'?5:2,id=r.signal+'|'+L.entry.toFixed(d)+'|'+L.target.toFixed(d);
if(state[s]!==id){await push(s+' '+r.signal,'Entry '+L.entry.toFixed(d)+'\nStop '+L.stop.toFixed(d)+'\nTarget '+L.target.toFixed(d)+'\n'+L.rr.toFixed(1)+'R. Untested rules: check your chart.');state[s]=id;fs.writeFileSync('state.json',JSON.stringify(state));}}}
status.push(s+': '+text);}
fs.writeFileSync('state.json',JSON.stringify(state));
if(TEST)await push('Nimsfx alerts test',status.join('\n'));
console.log(status.join('\n'));})().catch(e=>{console.error(e.message);process.exit(1)});
