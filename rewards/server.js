const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(process.env.DB||path.join(__dirname,'data.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT UNIQUE,pass TEXT,points INTEGER DEFAULT 0,admin INTEGER DEFAULT 0,sub_until INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER,exp INTEGER);
CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY,title TEXT,descr TEXT,points INTEGER);
CREATE TABLE IF NOT EXISTS claims(id INTEGER PRIMARY KEY,uid INTEGER,task INTEGER,proof TEXT,status TEXT DEFAULT 'pending',UNIQUE(uid,task));
CREATE TABLE IF NOT EXISTS rewards(id INTEGER PRIMARY KEY,title TEXT,cost INTEGER,subs_only INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS redeems(id INTEGER PRIMARY KEY,uid INTEGER,title TEXT,cost INTEGER,status TEXT DEFAULT 'pending');
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY,uid INTEGER,ref TEXT UNIQUE,status TEXT DEFAULT 'pending');`);
const get=(s,...a)=>db.prepare(s).get(...a),all=(s,...a)=>db.prepare(s).all(...a),run=(s,...a)=>db.prepare(s).run(...a);
const hash=(p,salt=crypto.randomBytes(16).toString('hex'))=>salt+':'+crypto.scryptSync(p,salt,32).toString('hex');
const check=(p,h)=>crypto.timingSafeEqual(Buffer.from(hash(p,h.split(':')[0])),Buffer.from(h));
const {ADMIN_USER,ADMIN_PASS}=process.env;
if(ADMIN_USER&&ADMIN_PASS&&!get('SELECT 1 FROM users WHERE admin=1'))run('INSERT INTO users(name,pass,admin) VALUES(?,?,1)',ADMIN_USER,hash(ADMIN_PASS));

class E extends Error{}
const need=(c,m)=>{if(!c)throw new E(m)};
const str=(v,max=200)=>{v=String(v??'').trim();need(v&&v.length<=max,'حقل ناقص أو طويل');return v};
const int=v=>{v=Number(v);need(Number.isInteger(v)&&v>0&&v<1e7,'رقم غير صحيح');return v};
const hits=new Map();setInterval(()=>hits.clear(),600000).unref();
function login(req,res,u){
 const t=crypto.randomBytes(24).toString('hex');
 run('INSERT INTO sessions VALUES(?,?,?)',t,u.id,Date.now()+7*864e5);
 const https=req.headers['x-forwarded-proto']==='https';
 res.setHeader('Set-Cookie',`s=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${https?'; Secure':''}`);
}
function api(route,b,req,res){
 const tok=/(?:^|; )s=([a-f0-9]+)/.exec(req.headers.cookie||'')?.[1];
 const me=tok&&get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.uid WHERE token=? AND exp>?',tok,Date.now());
 if(route==='register'||route==='login'){
  const ip=req.socket.remoteAddress,n=(hits.get(ip)||0)+1;hits.set(ip,n);need(n<=30,'محاولات كثيرة، انتظر');
  const name=str(b.name,30),pass=str(b.pass,100);
  if(route==='register'){need(pass.length>=8,'كلمة السر 8 أحرف على الأقل');need(!get('SELECT 1 FROM users WHERE name=?',name),'الاسم مستخدم');run('INSERT INTO users(name,pass) VALUES(?,?)',name,hash(pass));}
  const u=get('SELECT * FROM users WHERE name=?',name);need(u&&check(pass,u.pass),'الاسم أو كلمة السر خطأ');login(req,res,u);return {};
 }
 if(route==='logout'){run('DELETE FROM sessions WHERE token=?',tok||'');return {};}
 need(me,'سجّل دخولك');
 const sub=me.sub_until>Date.now();
 if(route==='state')return {
  me:{name:me.name,points:me.points,admin:!!me.admin,sub:sub?new Date(me.sub_until).toISOString().slice(0,10):null},
  tasks:all('SELECT t.*,c.status FROM tasks t LEFT JOIN claims c ON c.task=t.id AND c.uid=?',me.id),
  rewards:all('SELECT * FROM rewards'),
  redeems:all('SELECT title,cost,status FROM redeems WHERE uid=? ORDER BY id DESC',me.id),
  payment:get('SELECT status FROM payments WHERE uid=? ORDER BY id DESC',me.id)||null,
  ...(me.admin&&{queue:{
   claims:all("SELECT c.id,u.name||' — '||t.title||' — '||c.proof AS text FROM claims c JOIN users u ON u.id=c.uid JOIN tasks t ON t.id=c.task WHERE status='pending'"),
   redeems:all("SELECT r.id,u.name||' — '||r.title AS text FROM redeems r JOIN users u ON u.id=r.uid WHERE status='pending'"),
   payments:all("SELECT p.id,u.name||' — رقم العملية: '||p.ref AS text FROM payments p JOIN users u ON u.id=p.uid WHERE status='pending'")}})
 };
 if(route==='claim'){
  const t=get('SELECT * FROM tasks WHERE id=?',int(b.id));need(t,'المهمة غير موجودة');
  const old=get('SELECT * FROM claims WHERE uid=? AND task=?',me.id,t.id);need(!old||old.status==='rejected','سبق وأرسلتها');
  run("INSERT INTO claims(uid,task,proof) VALUES(?,?,?) ON CONFLICT(uid,task) DO UPDATE SET proof=excluded.proof,status='pending'",me.id,t.id,str(b.proof));return {};
 }
 if(route==='redeem'){
  const r=get('SELECT * FROM rewards WHERE id=?',int(b.id));need(r,'الجائزة غير موجودة');need(!r.subs_only||sub,'هذا العرض للمشتركين');
  need(run('UPDATE users SET points=points-? WHERE id=? AND points>=?',r.cost,me.id,r.cost).changes,'نقاطك لا تكفي');
  run('INSERT INTO redeems(uid,title,cost) VALUES(?,?,?)',me.id,r.title,r.cost);return {};
 }
 if(route==='pay'){
  need(!get("SELECT 1 FROM payments WHERE uid=? AND status='pending'",me.id),'عندك طلب قيد المراجعة');
  const ref=str(b.ref,60);need(!get('SELECT 1 FROM payments WHERE ref=?',ref),'رقم العملية مستخدم');
  run('INSERT INTO payments(uid,ref) VALUES(?,?)',me.id,ref);return {};
 }
 need(me.admin,'غير مسموح');
 if(route==='addTask'){run('INSERT INTO tasks(title,descr,points) VALUES(?,?,?)',str(b.title),str(b.descr,500),int(b.points));return {};}
 if(route==='addReward'){run('INSERT INTO rewards(title,cost,subs_only) VALUES(?,?,?)',str(b.title),int(b.cost),b.subs_only?1:0);return {};}
 if(route==='review'){
  const table={claims:'claims',redeems:'redeems',payments:'payments'}[b.kind];need(table,'نوع غير معروف');
  const x=get(`SELECT * FROM ${table} WHERE id=? AND status='pending'`,int(b.id));need(x,'تمت مراجعته');
  run(`UPDATE ${table} SET status=? WHERE id=?`,b.ok?'approved':'rejected',x.id);
  if(table==='claims'&&b.ok)run('UPDATE users SET points=points+(SELECT points FROM tasks WHERE id=?) WHERE id=?',x.task,x.uid);
  if(table==='redeems'&&!b.ok)run('UPDATE users SET points=points+? WHERE id=?',x.cost,x.uid);
  if(table==='payments'&&b.ok)run('UPDATE users SET sub_until=max(sub_until,?)+? WHERE id=?',Date.now(),30*864e5,x.uid);
  return {};
 }
 throw new E('غير موجود');
}
const page=()=>fs.readFileSync(path.join(__dirname,'public','index.html'));
http.createServer((req,res)=>{
 const send=(c,o)=>{res.writeHead(c,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(o))};
 if(req.method==='GET'&&req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(page())}
 if(req.method!=='POST'||!req.url.startsWith('/api/')||!/^application\/json/.test(req.headers['content-type']||''))return send(404,{error:'غير موجود'});
 let raw='';req.on('data',d=>{raw+=d;if(raw.length>1e4)req.destroy()});
 req.on('end',()=>{try{send(200,api(req.url.slice(5),JSON.parse(raw||'{}')||{},req,res))}catch(e){if(!(e instanceof E))console.error(e);send(400,{error:e instanceof E?e.message:'طلب غير صالح'})}});
}).listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)));
