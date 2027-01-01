const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const Core=require('./public/core.js');
const {TURSO_URL,TURSO_TOKEN,ADMIN_USER,ADMIN_PASS}=process.env;
if(process.env.RENDER&&!TURSO_URL)throw Error('TURSO_URL مطلوب حتى لا تضيع البيانات');
// التخزين: كل البيانات بسجل واحد (مناسب للبداية بعدد مستخدمين قليل وسيرفر واحد)
let sql;
if(TURSO_URL){
 sql=async(q,args=[])=>{
  const r=await fetch(TURSO_URL.replace(/^libsql:/,'https:')+'/v2/pipeline',{method:'POST',headers:{Authorization:'Bearer '+TURSO_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({requests:[{type:'execute',stmt:{sql:q,args:args.map(v=>({type:'text',value:String(v)}))}},{type:'close'}]})});
  if(!r.ok)throw Error('Turso HTTP '+r.status);const x=(await r.json()).results[0];if(x.type!=='ok')throw Error(x.error.message);
  return x.response.result.rows.map(row=>row[0].value);
 };
}else{
 const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(process.env.DB||path.join(__dirname,'data.db'));
 sql=async(q,args=[])=>{const s=db.prepare(q);if(s.columns().length)return s.all(...args).map(o=>Object.values(o)[0]);s.run(...args);return []};
}
const scrypt=(p,salt)=>salt+':'+crypto.scryptSync(p,salt,32).toString('hex');
const env={hash:async(n,p)=>scrypt(p,crypto.randomBytes(16).toString('hex')),verify:async(n,p,h)=>{const a=Buffer.from(scrypt(p,h.split(':')[0])),b=Buffer.from(h);return a.length===b.length&&crypto.timingSafeEqual(a,b)}};
let data,queue=Promise.resolve();
const save=d=>sql('INSERT INTO state(id,data) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',[JSON.stringify(d)]);
async function init(){
 await sql('CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY,data TEXT)');
 const [row]=await sql('SELECT data FROM state WHERE id=1');data=row?JSON.parse(row):Core.fresh();
 if(ADMIN_USER&&ADMIN_PASS&&!data.users.some(u=>u.role==='admin')){
  await Core.api(data,{device:'server'},'register',{name:ADMIN_USER,pass:ADMIN_PASS},env);data.users.at(-1).role='admin';
 }
 await save(data);
}
const hits=new Map();setInterval(()=>hits.clear(),60000).unref();
// الطلبات تنفذ بالدور على نسخة، ولا تعتمد إلا بعد نجاح الحفظ
async function handle(route,body,req,res){
 const cookie=n=>new RegExp('(?:^|; )'+n+'=([a-f0-9]+)').exec(req.headers.cookie||'')?.[1];
 const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',')[0];
 const n=(hits.get(ip)||0)+1;hits.set(ip,n);if(n>120)throw Object.assign(Error('طلبات كثيرة، انتظر دقيقة'),{user:true});
 const tok=cookie('s'),device=cookie('d')||crypto.randomBytes(12).toString('hex'),draft=structuredClone(data);
 const ses=tok&&draft.sessions[tok];
 const out=await Core.api(draft,{uid:ses?.exp>Date.now()?ses.uid:null,device},route,body,env);
 const secure=req.headers['x-forwarded-proto']==='https'?'; Secure':'',set=[`d=${device}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure}`];
 if('uid' in out){
  if(tok)delete draft.sessions[tok];
  for(const k in draft.sessions)if(draft.sessions[k].exp<Date.now())delete draft.sessions[k];
  const t=out.uid?crypto.randomBytes(24).toString('hex'):'';if(t)draft.sessions[t]={uid:out.uid,exp:Date.now()+7*864e5};
  set.push(`s=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${t?604800:0}${secure}`);
 }
 if(route!=='state'&&route!=='backup'){await save(draft);data=draft}
 res.setHeader('Set-Cookie',set);
 return out.error?[400,{error:out.error}]:[200,out.data||{}];
}
const FILES={'/':['public/index.html','text/html'],'/rewards/public/core.js':['public/core.js','text/javascript']};
const server=http.createServer((req,res)=>{
 const send=(c,o)=>{res.writeHead(c,{'Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'});res.end(JSON.stringify(o))};
 const f=req.method==='GET'&&FILES[req.url];
 if(f){res.writeHead(200,{'Content-Type':f[1]+'; charset=utf-8','X-Frame-Options':'DENY'});return res.end(fs.readFileSync(path.join(__dirname,f[0])))}
 if(req.method!=='POST'||!req.url.startsWith('/api/')||!/^application\/json/.test(req.headers['content-type']||''))return send(404,{error:'غير موجود'});
 let raw='';req.on('data',d=>{raw+=d;if(raw.length>1e4)req.destroy()});
 req.on('end',()=>{queue=queue.then(async()=>{try{send(...await handle(req.url.slice(5),JSON.parse(raw||'{}')||{},req,res))}catch(e){if(!e.user)console.error(e);send(400,{error:e.user?e.message:'طلب غير صالح'})}})});
});
init().then(()=>server.listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)))).catch(e=>{console.error(e);process.exit(1)});
