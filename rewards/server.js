const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {TURSO_URL,TURSO_TOKEN}=process.env;
if(process.env.RENDER&&!TURSO_URL)throw Error('TURSO_URL مطلوب حتى لا تضيع البيانات');
// قاعدة البيانات: Turso على الإنترنت، أو ملف SQLite للتجربة المحلية
let sql;
if(TURSO_URL){
 const arg=v=>v==null?{type:'null'}:typeof v==='number'?{type:'integer',value:String(v)}:{type:'text',value:String(v)};
 sql=async(q,args)=>{
  const r=await fetch(TURSO_URL.replace(/^libsql:/,'https:')+'/v2/pipeline',{method:'POST',headers:{Authorization:'Bearer '+TURSO_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({requests:[{type:'execute',stmt:{sql:q,args:args.map(arg)}},{type:'close'}]})});
  if(!r.ok)throw Error('Turso HTTP '+r.status);
  const x=(await r.json()).results[0];if(x.type!=='ok')throw Error(x.error.message);
  const {cols,rows,affected_row_count}=x.response.result;
  return {changes:affected_row_count,rows:rows.map(row=>Object.fromEntries(row.map((c,i)=>[cols[i].name,c.type==='null'?null:c.type==='integer'?Number(c.value):c.value])))};
 };
}else{
 const {DatabaseSync}=require('node:sqlite');
 const db=new DatabaseSync(process.env.DB||path.join(__dirname,'data.db'));
 sql=async(q,args)=>{const st=db.prepare(q);return st.columns().length?{rows:st.all(...args),changes:0}:{rows:[],changes:st.run(...args).changes}};
}
const all=async(q,...a)=>(await sql(q,a)).rows,get=async(q,...a)=>(await all(q,...a))[0],run=(q,...a)=>sql(q,a);
const SCHEMA=`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT UNIQUE,pass TEXT,points INTEGER DEFAULT 0,admin INTEGER DEFAULT 0,sub_until INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER,exp INTEGER);
CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY,title TEXT,descr TEXT,points INTEGER);
CREATE TABLE IF NOT EXISTS claims(id INTEGER PRIMARY KEY,uid INTEGER,task INTEGER,proof TEXT,status TEXT DEFAULT 'pending',UNIQUE(uid,task));
CREATE TABLE IF NOT EXISTS rewards(id INTEGER PRIMARY KEY,title TEXT,cost INTEGER,subs_only INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS redeems(id INTEGER PRIMARY KEY,uid INTEGER,title TEXT,cost INTEGER,status TEXT DEFAULT 'pending');
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY,uid INTEGER,ref TEXT UNIQUE,status TEXT DEFAULT 'pending');`;
const hash=(p,salt=crypto.randomBytes(16).toString('hex'))=>salt+':'+crypto.scryptSync(p,salt,32).toString('hex');
const check=(p,h)=>crypto.timingSafeEqual(Buffer.from(hash(p,h.split(':')[0])),Buffer.from(h));
const {ADMIN_USER,ADMIN_PASS}=process.env;
const TASKS=[['👋 عرّفنا بنفسك','اكتب اسمك الأول ومحافظتك.',20],['💡 اقترح ميزة','اكتب فكرة تحسّن التطبيق (سطرين على الأقل).',50],['📝 استبيان سريع','شنو أكثر جائزة تتمنى نضيفها؟ وليش؟',40],['📖 اقرأ الشروط','النقاط ليست نقوداً وتُمنح بعد المراجعة. اكتب هذه الفكرة بأسلوبك.',30],['💰 نصيحة ادخار','شارك نصيحة ادخار جربتها بنفسك.',40],['🐞 بلّغ عن خلل','وجدت خطأ بالموقع؟ صفه لنا بالتفصيل.',60],['🏪 دليل محلات','رشّح محلاً قريباً منك يستحق يكون راعياً، واذكر السبب.',70]];
const REWARDS=[['☕ قسيمة مقهى',300,0],['📱 رصيد موبايل',600,0],['🛍️ خصم متجر',200,0],['⭐ عرض المشتركين الخاص',250,1]];
async function init(){
 for(const q of SCHEMA.split(';').map(x=>x.trim()).filter(Boolean))await run(q);
 if(ADMIN_USER&&ADMIN_PASS&&!await get('SELECT 1 AS x FROM users WHERE admin=1'))await run('INSERT INTO users(name,pass,admin) VALUES(?,?,1)',ADMIN_USER,hash(ADMIN_PASS));
 if(!await get('SELECT 1 AS x FROM tasks'))for(const t of TASKS)await run('INSERT INTO tasks(title,descr,points) VALUES(?,?,?)',...t);
 if(!await get('SELECT 1 AS x FROM rewards'))for(const r of REWARDS)await run('INSERT INTO rewards(title,cost,subs_only) VALUES(?,?,?)',...r);
}
class E extends Error{}
const need=(c,m)=>{if(!c)throw new E(m)};
const str=(v,max=200)=>{v=String(v??'').trim();need(v&&v.length<=max,'حقل ناقص أو طويل');return v};
const int=v=>{v=Number(v);need(Number.isInteger(v)&&v>0&&v<1e7,'رقم غير صحيح');return v};
const int0=v=>{v=Number(v);need(Number.isSafeInteger(v)&&v>0,'رقم غير صحيح');return v};
const hits=new Map();setInterval(()=>hits.clear(),600000).unref();
async function login(req,res,u){
 const t=crypto.randomBytes(24).toString('hex');
 await run('INSERT INTO sessions VALUES(?,?,?)',t,u.id,Date.now()+7*864e5);
 const https=req.headers['x-forwarded-proto']==='https';
 res.setHeader('Set-Cookie',`s=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${https?'; Secure':''}`);
}
async function api(route,b,req,res){
 const tok=/(?:^|; )s=([a-f0-9]+)/.exec(req.headers.cookie||'')?.[1];
 const me=tok&&await get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.uid WHERE token=? AND exp>?',tok,Date.now());
 if(route==='register'||route==='login'){
  const name=str(b.name,30),pass=str(b.pass,100);
  const n=(hits.get(name)||0)+1;hits.set(name,n);need(n<=30,'محاولات كثيرة، انتظر');
  if(route==='register'){need(pass.length>=8,'كلمة السر 8 أحرف على الأقل');need(!await get('SELECT 1 AS x FROM users WHERE name=?',name),'الاسم مستخدم');await run('INSERT INTO users(name,pass) VALUES(?,?)',name,hash(pass));}
  const u=await get('SELECT * FROM users WHERE name=?',name);need(u&&check(pass,u.pass),'الاسم أو كلمة السر خطأ');await login(req,res,u);return {};
 }
 if(route==='logout'){await run('DELETE FROM sessions WHERE token=?',tok||'');return {};}
 need(me,'سجّل دخولك');
 const sub=me.sub_until>Date.now();
 if(route==='state')return {
  me:{name:me.name,points:me.points,admin:!!me.admin,sub:sub?new Date(me.sub_until).toISOString().slice(0,10):null},
  tasks:await all('SELECT t.*,c.status FROM tasks t LEFT JOIN claims c ON c.task=t.id AND c.uid=?',me.id),
  rewards:await all('SELECT * FROM rewards'),
  redeems:await all('SELECT title,cost,status FROM redeems WHERE uid=? ORDER BY id DESC',me.id),
  payment:await get('SELECT status FROM payments WHERE uid=? ORDER BY id DESC',me.id)||null,
  ...(me.admin&&{queue:{
   claims:await all("SELECT c.id,u.name||' — '||t.title||' — '||c.proof AS text FROM claims c JOIN users u ON u.id=c.uid JOIN tasks t ON t.id=c.task WHERE status='pending'"),
   redeems:await all("SELECT r.id,u.name||' — '||r.title AS text FROM redeems r JOIN users u ON u.id=r.uid WHERE status='pending'"),
   payments:await all("SELECT p.id,u.name||' — رقم العملية: '||p.ref AS text FROM payments p JOIN users u ON u.id=p.uid WHERE status='pending'")}})
 };
 if(route==='claim'){
  const t=await get('SELECT * FROM tasks WHERE id=?',int(b.id));need(t,'المهمة غير موجودة');
  const old=await get('SELECT * FROM claims WHERE uid=? AND task=?',me.id,t.id);need(!old||old.status==='rejected','سبق وأرسلتها');
  await run("INSERT INTO claims(uid,task,proof) VALUES(?,?,?) ON CONFLICT(uid,task) DO UPDATE SET proof=excluded.proof,status='pending' WHERE claims.status='rejected'",me.id,t.id,str(b.proof));return {};
 }
 if(route==='redeem'){
  const r=await get('SELECT * FROM rewards WHERE id=?',int(b.id));need(r,'الجائزة غير موجودة');need(!r.subs_only||sub,'هذا العرض للمشتركين');
  need((await run('UPDATE users SET points=points-? WHERE id=? AND points>=?',r.cost,me.id,r.cost)).changes,'نقاطك لا تكفي');
  await run('INSERT INTO redeems(uid,title,cost) VALUES(?,?,?)',me.id,r.title,r.cost);return {};
 }
 if(route==='pay'){
  need(!await get("SELECT 1 AS x FROM payments WHERE uid=? AND status='pending'",me.id),'عندك طلب قيد المراجعة');
  const ref=str(b.ref,60);need(!await get('SELECT 1 AS x FROM payments WHERE ref=?',ref),'رقم العملية مستخدم');
  await run('INSERT INTO payments(uid,ref) VALUES(?,?)',me.id,ref);return {};
 }
 need(me.admin,'غير مسموح');
 if(route==='addTask'){await run('INSERT INTO tasks(title,descr,points) VALUES(?,?,?)',str(b.title),str(b.descr,500),int(b.points));return {};}
 if(route==='addReward'){await run('INSERT INTO rewards(title,cost,subs_only) VALUES(?,?,?)',str(b.title),int(b.cost),b.subs_only?1:0);return {};}
 if(route==='delTask'){await run('DELETE FROM claims WHERE task=?',int0(b.id));await run('DELETE FROM tasks WHERE id=?',int0(b.id));return {};}
 if(route==='delReward'){await run('DELETE FROM rewards WHERE id=?',int0(b.id));return {};}
 if(route==='review'){
  const table={claims:'claims',redeems:'redeems',payments:'payments'}[b.kind];need(table,'نوع غير معروف');
  const x=await get(`SELECT * FROM ${table} WHERE id=? AND status='pending'`,int(b.id));need(x,'تمت مراجعته');
  need((await run(`UPDATE ${table} SET status=? WHERE id=? AND status='pending'`,b.ok?'approved':'rejected',x.id)).changes,'تمت مراجعته');
  if(table==='claims'&&b.ok)await run('UPDATE users SET points=points+(SELECT points FROM tasks WHERE id=?) WHERE id=?',x.task,x.uid);
  if(table==='redeems'&&!b.ok)await run('UPDATE users SET points=points+? WHERE id=?',x.cost,x.uid);
  if(table==='payments'&&b.ok)await run('UPDATE users SET sub_until=max(sub_until,?)+? WHERE id=?',Date.now(),30*864e5,x.uid);
  return {};
 }
 throw new E('غير موجود');
}
const page=()=>fs.readFileSync(path.join(__dirname,'public','index.html'));
const server=http.createServer((req,res)=>{
 const send=(c,o)=>{res.writeHead(c,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(o))};
 if(req.method==='GET'&&req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(page())}
 if(req.method!=='POST'||!req.url.startsWith('/api/')||!/^application\/json/.test(req.headers['content-type']||''))return send(404,{error:'غير موجود'});
 let raw='';req.on('data',d=>{raw+=d;if(raw.length>1e4)req.destroy()});
 req.on('end',async()=>{try{send(200,await api(req.url.slice(5),JSON.parse(raw||'{}')||{},req,res))}catch(e){if(!(e instanceof E))console.error(e);send(400,{error:e instanceof E?e.message:'طلب غير صالح'})}});
});
init().then(()=>server.listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)))).catch(e=>{console.error(e);process.exit(1)});
