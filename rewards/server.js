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
const TASKS=[
['👋 عرّفنا بنفسك','اكتب اسمك الأول ومحافظتك.',20,'سهلة',''],
['💡 اقترح ميزة','اكتب فكرة تحسّن التطبيق (سطرين على الأقل).',50,'إبداعية',''],
['📝 استبيان سريع','شنو أكثر جائزة تتمنى نضيفها؟ وليش؟',40,'مجتمع',''],
['📖 اقرأ الشروط','النقاط ليست نقوداً وتُمنح بعد المراجعة. اكتب هذه الفكرة بأسلوبك.',30,'سهلة',''],
['💰 نصيحة ادخار','شارك نصيحة ادخار جربتها بنفسك.',40,'مجتمع',''],
['🐞 بلّغ عن خلل','وجدت خطأ بالموقع؟ صفه لنا بالتفصيل.',60,'إبداعية',''],
['🏪 دليل محلات','رشّح محلاً قريباً منك يستحق يكون راعياً، واذكر السبب.',70,'مجتمع',''],
['🧠 سؤال: العاصمة','ما هي عاصمة العراق؟',10,'أسئلة','بغداد'],
['🔢 سؤال: حساب','كم يساوي 15 × 4؟ (اكتب الرقم)',10,'أسئلة','60'],
['🌊 سؤال: أنهار','اذكر النهر الذي يبدأ بحرف الدال ويمر ببغداد.',10,'أسئلة','دجلة'],
['🪐 سؤال: فلك','ما هو أكبر كوكب في المجموعة الشمسية؟',15,'أسئلة','المشتري'],
['🎨 شعار للموقع','صف فكرة شعار تناسب «نقاطي»: الألوان والشكل.',60,'إبداعية',''],
['🗣️ رأيك يهمنا','قيّم تجربتك بصراحة: شنو عجبك وشنو ما عجبك؟',35,'مجتمع','']
];
const REWARDS=[['☕ قسيمة مقهى',300,0],['📱 رصيد موبايل',600,0],['🛍️ خصم متجر',200,0],['⭐ عرض المشتركين الخاص',250,1]];
async function init(){
 for(const q of SCHEMA.split(';').map(x=>x.trim()).filter(Boolean))await run(q);
 if(ADMIN_USER&&ADMIN_PASS&&!await get('SELECT 1 AS x FROM users WHERE admin=1'))await run('INSERT INTO users(name,pass,admin) VALUES(?,?,1)',ADMIN_USER,hash(ADMIN_PASS));
 for(const c of ["users ADD COLUMN earned INTEGER DEFAULT 0","users ADD COLUMN streak INTEGER DEFAULT 0","users ADD COLUMN last_day TEXT DEFAULT ''","users ADD COLUMN created INTEGER DEFAULT 0","users ADD COLUMN last_login INTEGER DEFAULT 0","tasks ADD COLUMN cat TEXT DEFAULT 'سهلة'","tasks ADD COLUMN answer TEXT DEFAULT ''"])
  try{await run('ALTER TABLE '+c)}catch(e){if(!/duplicate column/i.test(e.message))throw e}
 await run('CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY)');
 await run('CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,uid INTEGER,amount INTEGER,reason TEXT,at INTEGER)');
 await run('CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY,uid INTEGER,type TEXT,body TEXT,reply TEXT,at INTEGER)');
 await run('CREATE TABLE IF NOT EXISTS finance(id INTEGER PRIMARY KEY,type TEXT,amount INTEGER,note TEXT,at INTEGER)');
 if((await run("INSERT OR IGNORE INTO meta VALUES('ledger1')")).changes)await run("INSERT INTO ledger(uid,amount,reason,at) SELECT id,points,'رصيد سابق',? FROM users WHERE points>0",Date.now());
 // تُضاف المهام الافتراضية مرة واحدة حتى لا ترجع المحذوفة
 if((await run("INSERT OR IGNORE INTO meta VALUES('seed2')")).changes)for(const [title,descr,points,cat,answer] of TASKS){
  if((await run('UPDATE tasks SET cat=?,answer=? WHERE title=?',cat,answer,title)).changes)continue;
  await run('INSERT INTO tasks(title,descr,points,cat,answer) VALUES(?,?,?,?,?)',title,descr,points,cat,answer);
 }
 if(!await get('SELECT 1 AS x FROM rewards'))for(const r of REWARDS)await run('INSERT INTO rewards(title,cost,subs_only) VALUES(?,?,?)',...r);
}
const day=(off=0)=>new Date(Date.now()+3*36e5-off*864e5).toISOString().slice(0,10); // توقيت بغداد
const norm=v=>String(v).trim().replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/^(نهر|كوكب) /,'');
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
const log=(uid,amount,reason)=>run('INSERT INTO ledger(uid,amount,reason,at) VALUES(?,?,?,?)',uid,amount,reason,Date.now());
async function api(route,b,req,res){
 const tok=/(?:^|; )s=([a-f0-9]+)/.exec(req.headers.cookie||'')?.[1];
 const me=tok&&await get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.uid WHERE token=? AND exp>?',tok,Date.now());
 if(route==='register'||route==='login'){
  const name=str(b.name,30),pass=str(b.pass,100);
  const n=(hits.get(name)||0)+1;hits.set(name,n);need(n<=30,'محاولات كثيرة، انتظر');
  if(route==='register'){need(pass.length>=8,'كلمة السر 8 أحرف على الأقل');need(!await get('SELECT 1 AS x FROM users WHERE name=?',name),'الاسم مستخدم');await run('INSERT INTO users(name,pass,created) VALUES(?,?,?)',name,hash(pass),Date.now());}
  const u=await get('SELECT * FROM users WHERE name=?',name);need(u&&check(pass,u.pass),'الاسم أو كلمة السر خطأ');await run('UPDATE users SET last_login=? WHERE id=?',Date.now(),u.id);await login(req,res,u);return {};
 }
 if(route==='logout'){await run('DELETE FROM sessions WHERE token=?',tok||'');return {};}
 need(me,'سجّل دخولك');
 const sub=me.sub_until>Date.now();
 if(route==='state')return {
  me:{name:me.name,points:me.points,earned:me.earned,streak:me.last_day>=day(1)?me.streak:0,claimedToday:me.last_day===day(),admin:!!me.admin,sub:sub?new Date(me.sub_until).toISOString().slice(0,10):null},
  ledger:await all('SELECT id,amount,reason,at FROM ledger WHERE uid=? ORDER BY id DESC LIMIT 100',me.id),
  wallet:await get("SELECT (SELECT COALESCE(SUM(t.points),0) FROM claims c JOIN tasks t ON t.id=c.task WHERE c.uid=? AND c.status='pending') AS pending,(SELECT COALESCE(SUM(cost),0) FROM redeems WHERE uid=? AND status<>'rejected') AS used,(SELECT COALESCE(SUM(cost),0) FROM redeems WHERE uid=? AND status='rejected') AS cancelled",me.id,me.id,me.id),
  tickets:await all('SELECT id,type,body,reply FROM tickets WHERE uid=? ORDER BY id DESC LIMIT 30',me.id),
  top:await all('SELECT name,earned FROM users WHERE admin=0 ORDER BY earned DESC,id LIMIT 10'),
  tasks:await all('SELECT t.id,t.title,t.descr,t.points,t.cat,t.answer<>\'\' AS quiz,c.status FROM tasks t LEFT JOIN claims c ON c.task=t.id AND c.uid=?',me.id),
  rewards:await all('SELECT * FROM rewards'),
  redeems:await all('SELECT title,cost,status FROM redeems WHERE uid=? ORDER BY id DESC',me.id),
  payment:await get('SELECT status FROM payments WHERE uid=? ORDER BY id DESC',me.id)||null,
  ...(me.admin&&{users:await all('SELECT name,points,created,last_login,sub_until FROM users WHERE admin=0 ORDER BY last_login DESC LIMIT 500'),stats:await get("SELECT (SELECT COUNT(*) FROM users WHERE admin=0) AS users,(SELECT COUNT(*) FROM users WHERE admin=0 AND last_login>?) AS active,(SELECT COALESCE(SUM(amount),0) FROM ledger WHERE amount>0 AND reason NOT LIKE 'إرجاع%') AS granted,(SELECT COALESCE(SUM(cost),0) FROM redeems WHERE status='approved') AS redeemed",Date.now()-7*864e5),
   finance:await all('SELECT type,SUM(amount) AS total FROM finance GROUP BY type'),
   openTickets:await all("SELECT t.id,u.name||' — '||t.type||': '||t.body AS text FROM tickets t JOIN users u ON u.id=t.uid WHERE reply IS NULL"),queue:{
   claims:await all("SELECT c.id,u.name||' — '||t.title||' — '||c.proof AS text FROM claims c JOIN users u ON u.id=c.uid JOIN tasks t ON t.id=c.task WHERE status='pending'"),
   redeems:await all("SELECT r.id,u.name||' — '||r.title AS text FROM redeems r JOIN users u ON u.id=r.uid WHERE status='pending'"),
   payments:await all("SELECT p.id,u.name||' — رقم العملية: '||p.ref AS text FROM payments p JOIN users u ON u.id=p.uid WHERE status='pending'")}})
 };
 if(route==='claim'){
  const t=await get('SELECT * FROM tasks WHERE id=?',int(b.id));need(t,'المهمة غير موجودة');
  const old=await get('SELECT * FROM claims WHERE uid=? AND task=?',me.id,t.id);need(!old||old.status==='rejected','سبق وأرسلتها');
  await run("INSERT INTO claims(uid,task,proof) VALUES(?,?,?) ON CONFLICT(uid,task) DO UPDATE SET proof=excluded.proof,status='pending' WHERE claims.status='rejected'",me.id,t.id,str(b.proof));
  if(t.answer){
   const ok=norm(b.proof)===norm(t.answer);
   const done=(await run("UPDATE claims SET status=? WHERE uid=? AND task=? AND status='pending'",ok?'approved':'rejected',me.id,t.id)).changes;
   if(ok&&done){await run('UPDATE users SET points=points+?,earned=earned+? WHERE id=?',t.points,t.points,me.id);await log(me.id,t.points,'مهمة: '+t.title)}
   need(ok,'إجابة غير صحيحة، حاول مرة ثانية');return {auto:true};
  }
  return {};
 }
 if(route==='daily'){
  const streak=me.last_day===day(1)?me.streak+1:1,bonus=5*Math.min(streak,7);
  need((await run('UPDATE users SET points=points+?,earned=earned+?,streak=?,last_day=? WHERE id=? AND last_day<>?',bonus,bonus,streak,day(),me.id,day())).changes,'استلمت مكافأة اليوم، ارجع باچر');
  await log(me.id,bonus,'المكافأة اليومية');return {bonus};
 }
 if(route==='redeem'){
  const r=await get('SELECT * FROM rewards WHERE id=?',int(b.id));need(r,'الجائزة غير موجودة');need(!r.subs_only||sub,'هذا العرض للمشتركين');
  need((await run('UPDATE users SET points=points-? WHERE id=? AND points>=?',r.cost,me.id,r.cost)).changes,'نقاطك لا تكفي');
  await run('INSERT INTO redeems(uid,title,cost) VALUES(?,?,?)',me.id,r.title,r.cost);await log(me.id,-r.cost,'استبدال: '+r.title);return {};
 }
 if(route==='pay'){
  need(!await get("SELECT 1 AS x FROM payments WHERE uid=? AND status='pending'",me.id),'عندك طلب قيد المراجعة');
  const ref=str(b.ref,60);need(!await get('SELECT 1 AS x FROM payments WHERE ref=?',ref),'رقم العملية مستخدم');
  await run('INSERT INTO payments(uid,ref) VALUES(?,?)',me.id,ref);return {};
 }
 if(route==='ticket'){
  need((await get('SELECT COUNT(*) AS n FROM tickets WHERE uid=? AND reply IS NULL',me.id)).n<5,'عندك تذاكر كثيرة مفتوحة');
  await run('INSERT INTO tickets(uid,type,body,at) VALUES(?,?,?,?)',me.id,str(b.type,40),str(b.body,600),Date.now());return {};
 }
 need(me.admin,'غير مسموح');
 if(route==='reply'){await run('UPDATE tickets SET reply=? WHERE id=?',str(b.reply,600),int0(b.id));return {};}
 if(route==='addMoney'){need(['revenue','rewards','operating'].includes(b.type),'نوع غير معروف');await run('INSERT INTO finance(type,amount,note,at) VALUES(?,?,?,?)',b.type,int(b.amount),str(b.note),Date.now());return {};}
 if(route==='addTask'){await run('INSERT INTO tasks(title,descr,points) VALUES(?,?,?)',str(b.title),str(b.descr,500),int(b.points));return {};}
 if(route==='addReward'){await run('INSERT INTO rewards(title,cost,subs_only) VALUES(?,?,?)',str(b.title),int(b.cost),b.subs_only?1:0);return {};}
 if(route==='delTask'){await run('DELETE FROM claims WHERE task=?',int0(b.id));await run('DELETE FROM tasks WHERE id=?',int0(b.id));return {};}
 if(route==='delReward'){await run('DELETE FROM rewards WHERE id=?',int0(b.id));return {};}
 if(route==='review'){
  const table={claims:'claims',redeems:'redeems',payments:'payments'}[b.kind];need(table,'نوع غير معروف');
  const x=await get(`SELECT * FROM ${table} WHERE id=? AND status='pending'`,int(b.id));need(x,'تمت مراجعته');
  need((await run(`UPDATE ${table} SET status=? WHERE id=? AND status='pending'`,b.ok?'approved':'rejected',x.id)).changes,'تمت مراجعته');
  if(table==='claims'&&b.ok)await run('UPDATE users SET points=points+(SELECT points FROM tasks WHERE id=?),earned=earned+(SELECT points FROM tasks WHERE id=?) WHERE id=?',x.task,x.task,x.uid);
  if(table==='claims'&&b.ok){const t=await get('SELECT title,points FROM tasks WHERE id=?',x.task);if(t)await log(x.uid,t.points,'مهمة: '+t.title)}
  if(table==='redeems'&&!b.ok){await run('UPDATE users SET points=points+? WHERE id=?',x.cost,x.uid);await log(x.uid,x.cost,'إرجاع: '+x.title)}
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
