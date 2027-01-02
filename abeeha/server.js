const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {TURSO_URL,TURSO_TOKEN,ADMIN_PHONE,ADMIN_PASS}=process.env;
if(process.env.RENDER&&!TURSO_URL)throw Error('TURSO_URL مطلوب حتى لا تضيع البيانات');
// ---------- قاعدة البيانات ----------
let exec;
if(TURSO_URL){
 const arg=v=>v==null?{type:'null'}:typeof v==='number'?{type:'integer',value:String(Math.trunc(v))}:{type:'text',value:String(v)};
 exec=async(sql,args)=>{
  const r=await fetch(TURSO_URL.replace(/^libsql:/,'https:')+'/v2/pipeline',{method:'POST',headers:{Authorization:'Bearer '+TURSO_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({requests:[{type:'execute',stmt:{sql,args:args.map(arg)}},{type:'close'}]})});
  if(!r.ok)throw Error('Turso HTTP '+r.status);const x=(await r.json()).results[0];if(x.type!=='ok')throw Error(x.error.message);
  const {cols,rows,affected_row_count,last_insert_rowid}=x.response.result;
  return {changes:affected_row_count,id:Number(last_insert_rowid),rows:rows.map(row=>Object.fromEntries(row.map((c,i)=>[cols[i].name,c.type==='null'?null:c.type==='integer'?Number(c.value):c.value])))};
 };
}else{
 const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(process.env.DB||path.join(__dirname,'data.db'));
 exec=async(sql,args)=>{const s=db.prepare(sql);if(s.columns().length)return {rows:s.all(...args),changes:0};const r=s.run(...args);return {rows:[],changes:Number(r.changes),id:Number(r.lastInsertRowid)}};
}
const all=async(s,...a)=>(await exec(s,a)).rows,one=async(s,...a)=>(await all(s,...a))[0],run=(s,...a)=>exec(s,a);
const SCHEMA=`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT,phone TEXT UNIQUE,email TEXT DEFAULT '',pass TEXT,recovery TEXT,avatar INTEGER,city TEXT DEFAULT '',area TEXT DEFAULT '',role TEXT DEFAULT 'user',status TEXT DEFAULT 'active',verified INTEGER DEFAULT 0,created INTEGER,seen INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER,exp INTEGER);
CREATE TABLE IF NOT EXISTS listings(id INTEGER PRIMARY KEY,uid INTEGER,title TEXT,descr TEXT,price INTEGER,cat TEXT,city TEXT,area TEXT,cond TEXT,nego INTEGER,deliv INTEGER,phone TEXT,brand TEXT,model TEXT,status TEXT DEFAULT 'active',featured_until INTEGER DEFAULT 0,home_until INTEGER DEFAULT 0,bumped INTEGER,views INTEGER DEFAULT 0,created INTEGER,updated INTEGER,search TEXT);
CREATE INDEX IF NOT EXISTS l_feed ON listings(status,cat,city,bumped);
CREATE INDEX IF NOT EXISTS l_user ON listings(uid,status);
CREATE TABLE IF NOT EXISTS images(id INTEGER PRIMARY KEY,uid INTEGER,lid INTEGER,pos INTEGER DEFAULT 0,data TEXT,created INTEGER);
CREATE INDEX IF NOT EXISTS i_lid ON images(lid,pos);
CREATE TABLE IF NOT EXISTS favorites(uid INTEGER,lid INTEGER,PRIMARY KEY(uid,lid));
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,sender INTEGER,receiver INTEGER,lid INTEGER,body TEXT,created INTEGER,seen INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS m_to ON messages(receiver,seen);
CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY,uid INTEGER,text TEXT,link TEXT,created INTEGER,seen INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY,uid INTEGER,lid INTEGER,reason TEXT,details TEXT,status TEXT DEFAULT 'open',reply TEXT,created INTEGER);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY,uid INTEGER,lid INTEGER,service TEXT,amount INTEGER,status TEXT DEFAULT 'pending',ref TEXT UNIQUE,created INTEGER);
CREATE TABLE IF NOT EXISTS views(lid INTEGER,viewer TEXT,day TEXT,PRIMARY KEY(lid,viewer,day));
CREATE TABLE IF NOT EXISTS limits(k TEXT PRIMARY KEY,n INTEGER,ends INTEGER);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT)`;
const DEFAULTS={
 categories:['سيارات','موبايلات','إلكترونيات','عقارات','أثاث','ملابس','أجهزة منزلية','وظائف وخدمات','أخرى'],
 cities:['بغداد','البصرة','نينوى','أربيل','النجف','كربلاء','كركوك','بابل','ذي قار','ديالى','الأنبار','السليمانية','دهوك','واسط','ميسان','المثنى','القادسية','صلاح الدين'],
 services:{featured:{name:'إعلان مميز',price:5000,days:7},home:{name:'إبراز بالرئيسية',price:10000,days:3},bump:{name:'رفع للأعلى',price:2000,days:0}},
 payinfo:'',areas:{},banned:['سلاح','مسدس','بندقية','عتاد','ذخيرة','مخدر','حشيش','كبتاجون','جواز سفر','هوية مزورة','عملة مزورة']
};
const config=async()=>{const c={...DEFAULTS};for(const r of await all('SELECT * FROM settings'))c[r.k]=JSON.parse(r.v);return c};
// ---------- أدوات ----------
const fail=(m,extra)=>{throw Object.assign(Error(m),{user:true,extra})},need=(c,m)=>{if(!c)fail(m)};
const str=(v,min,max,name)=>{v=String(v??'').trim();need(v.length>=min&&v.length<=max,`${name}: من ${min} إلى ${max} حرف`);return v};
const num=(v,name)=>{v=Number(v);need(Number.isSafeInteger(v)&&v>0&&v<=1e12,name+' غير صحيح');return v};
const phoneOf=v=>{v=String(v??'').replace(/[\s-]/g,'').replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d));need(/^07\d{9}$/.test(v),'رقم الهاتف 11 رقم ويبدأ بـ 07');return v};
const norm=s=>String(s).toLowerCase().replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/[ً-ْـ]/g,'').replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\s+/g,' ').trim();
const like=w=>'%'+w.replace(/[\\%_]/g,'\\$&')+'%';
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const hashPass=(p,salt=crypto.randomBytes(16).toString('hex'))=>salt+':'+crypto.scryptSync(p,salt,32).toString('hex');
const checkPass=(p,h)=>crypto.timingSafeEqual(Buffer.from(hashPass(p,h.split(':')[0])),Buffer.from(h));
const newPass=p=>{p=String(p??'');need(p.length>=8&&p.length<=100,'كلمة السر 8 أحرف على الأقل');return p};
const buckets=new Map();
const limit=(key,max,ms)=>{const now=Date.now();let b=buckets.get(key);if(!b||b.end<now)buckets.set(key,b={n:0,end:now+ms});need(++b.n<=max,'محاولات كثيرة، انتظر قليلاً')};
setInterval(()=>{for(const [k,b] of buckets)if(b.end<Date.now())buckets.delete(k)},60000).unref();
const guard=async(key,max,ms)=>{const now=Date.now();await run('INSERT INTO limits(k,n,ends) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN limits.ends<? THEN 1 ELSE limits.n+1 END,ends=CASE WHEN limits.ends<? THEN ? ELSE limits.ends END',key,now+ms,now,now,now+ms);need((await one('SELECT n FROM limits WHERE k=?',key)).n<=max,'محاولات كثيرة، انتظر قليلاً')};
const notify=(uid,text,link='')=>run('INSERT INTO notes(uid,text,link,created) VALUES(?,?,?,?)',uid,text,link,Date.now());
const CARD="SELECT l.id,l.uid,l.title,l.price,l.city,l.cond,l.cat,l.status,l.views,l.created,l.featured_until,(SELECT id FROM images i WHERE i.lid=l.id ORDER BY pos LIMIT 1) AS img FROM listings l";
const LIFE=60*864e5;
async function expire(){for(const l of await all("SELECT id,uid,title FROM listings WHERE status='active' AND updated<? LIMIT 50",Date.now()-LIFE))if((await run("UPDATE listings SET status='expired' WHERE id=? AND status='active'",l.id)).changes)await notify(l.uid,'انتهت مدة إعلانك: '+l.title,'#ad/'+l.id)}
const owned=async(me,id)=>{const l=await one('SELECT * FROM listings WHERE id=?',num(id,'الإعلان'));need(l&&l.uid===me.id&&l.status!=='deleted','الإعلان غير موجود');return l};
const remove=async l=>{await run("UPDATE listings SET status='deleted' WHERE id=?",l.id);await run('DELETE FROM images WHERE lid=?',l.id);await run('DELETE FROM favorites WHERE lid=?',l.id)};
const publicUser='id,name,city,area,verified,avatar,created';
// ---------- الواجهة البرمجية ----------
const open={
 async me(b,c){
  const me=c.me;return {config:await config(),me:me&&{id:me.id,name:me.name,phone:me.phone,email:me.email,city:me.city,area:me.area,role:me.role,avatar:me.avatar,verified:me.verified},
   unread:me?{messages:(await one('SELECT COUNT(*) AS n FROM messages WHERE receiver=? AND seen=0',me.id)).n,notes:(await one('SELECT COUNT(*) AS n FROM notes WHERE uid=? AND seen=0',me.id)).n}:{messages:0,notes:0}};
 },
 async register(b,c){
  await guard('reg:'+c.ip,5,36e5);const phone=phoneOf(b.phone),name=str(b.name,2,40,'الاسم'),pass=newPass(b.password);
  need(!await one('SELECT 1 AS x FROM users WHERE phone=?',phone),'الرقم مسجل سابقاً');
  const recovery=crypto.randomBytes(6).toString('hex').toUpperCase();
  const {id}=await run('INSERT INTO users(name,phone,pass,recovery,city,created,seen) VALUES(?,?,?,?,?,?,?)',name,phone,hashPass(pass),sha(recovery),String(b.city||'').slice(0,30),Date.now(),Date.now());
  c.login=id;return {recovery};
 },
 async login(b,c){
  const phone=phoneOf(b.phone);await guard('in:'+phone,8,6e5);await guard('ip:'+c.ip,30,6e5);
  const u=await one('SELECT * FROM users WHERE phone=?',phone);need(u&&checkPass(String(b.password),u.pass),'الرقم أو كلمة السر خطأ');need(u.status==='active','الحساب موقوف');c.login=u.id;return {};
 },
 async recover(b,c){
  const phone=phoneOf(b.phone);await guard('rec:'+phone,5,36e5);await guard('rec-ip:'+c.ip,15,36e5);const u=await one('SELECT * FROM users WHERE phone=?',phone);
  need(u&&u.recovery===sha(String(b.code).trim().toUpperCase()),'الرقم أو رمز الاسترجاع خطأ');
  const code=crypto.randomBytes(6).toString('hex').toUpperCase();
  await run('UPDATE users SET pass=?,recovery=? WHERE id=?',hashPass(newPass(b.password)),sha(code),u.id);await run('DELETE FROM sessions WHERE uid=?',u.id);return {recovery:code};
 },
 async search(b){
  await expire();const w=["l.status='active'"],a=[],add=(s,v)=>{w.push(s);a.push(v)};
  norm(String(b.q||'').slice(0,80)).split(' ').filter(Boolean).slice(0,6).forEach(x=>add("l.search LIKE ? ESCAPE '\\'",like(x)));
  for(const k of ['cat','city','cond'])if(b[k])add(`l.${k}=?`,String(b[k]));
  if(b.area)add("l.area LIKE ? ESCAPE '\\'",like(String(b.area).slice(0,40)));
  if(+b.min>0)add('l.price>=?',Math.trunc(+b.min));if(+b.max>0)add('l.price<=?',Math.trunc(+b.max));
  if(b.nego)w.push('l.nego=1');if(b.deliv)w.push('l.deliv=1');
  const now=Date.now(),order={cheap:'l.price ASC',expensive:'l.price DESC',views:'l.views DESC'}[b.sort]||`(l.featured_until>${now}) DESC,l.bumped DESC`;
  const page=Math.max(0,Math.min(500,Math.trunc(+b.page)||0)),where=' WHERE '+w.join(' AND ');
  const total=(await one('SELECT COUNT(*) AS n FROM listings l'+where,...a)).n;
  const items=await all(`${CARD}${where} ORDER BY ${order},l.id DESC LIMIT 12 OFFSET ${page*12}`,...a);
  const filtered=w.length>1||page>0;
  return {items,total,more:(page+1)*12<total,home:filtered?[]:await all(CARD+" WHERE l.status='active' AND l.home_until>? ORDER BY l.home_until DESC LIMIT 6",now)};
 },
 async listing(b,c){
  const me=c.me,l=await one('SELECT * FROM listings WHERE id=?',num(b.id,'الإعلان'));
  const own=me&&l&&l.uid===me.id,staff=me&&me.role!=='user';
  need(l&&l.status!=='deleted'&&(l.status==='active'||l.status==='sold'||own||staff),'الإعلان غير موجود أو تم حذفه');
  if(!own&&(await run('INSERT OR IGNORE INTO views VALUES(?,?,?)',l.id,me?'u'+me.id:c.device,new Date().toISOString().slice(0,10))).changes){await run('UPDATE listings SET views=views+1 WHERE id=?',l.id);l.views++}
  delete l.search;
  return {listing:l,own:!!own,images:(await all('SELECT id FROM images WHERE lid=? ORDER BY pos',l.id)).map(x=>x.id),seller:await one(`SELECT ${publicUser} FROM users WHERE id=?`,l.uid),saved:!!(me&&await one('SELECT 1 AS x FROM favorites WHERE uid=? AND lid=?',me.id,l.id))};
 }
};
const user={
 async logout(b,c){await run('DELETE FROM sessions WHERE token=?',c.token);c.logout=true;return {}},
 async profile(b,c){
  const avatar=b.avatar?num(b.avatar,'الصورة'):c.me.avatar;if(b.avatar)need(await one('SELECT 1 AS x FROM images WHERE id=? AND uid=? AND lid IS NULL',avatar,c.me.id),'صورة غير صالحة');
  if(b.avatar){await run('DELETE FROM images WHERE uid=? AND lid=0 AND id<>?',c.me.id,avatar);await run('UPDATE images SET lid=0 WHERE id=?',avatar)}
  const email=String(b.email||'').trim().slice(0,80);need(!email||/^\S+@\S+\.\S+$/.test(email),'البريد غير صحيح');
  await run('UPDATE users SET name=?,email=?,city=?,area=?,avatar=? WHERE id=?',str(b.name,2,40,'الاسم'),email,String(b.city||'').slice(0,30),String(b.area||'').slice(0,40),avatar,c.me.id);return {};
 },
 async password(b,c){await guard('pw:'+c.me.id,5,36e5);need(checkPass(String(b.old),c.me.pass),'كلمة السر الحالية خطأ');await run('UPDATE users SET pass=? WHERE id=?',hashPass(newPass(b.password)),c.me.id);await run('DELETE FROM sessions WHERE uid=? AND token<>?',c.me.id,c.token);return {}},
 async upload(b,c){
  limit('up:'+c.me.id,60,36e5);const data=String(b.data||'');need(data.length<=400000&&/^[A-Za-z0-9+/]+={0,2}$/.test(data),'الصورة كبيرة أو غير صالحة');
  const h=Buffer.from(data.slice(0,8),'base64');need(h[0]===0xff&&h[1]===0xd8&&h[2]===0xff,'المسموح صور فقط');
  await run('DELETE FROM images WHERE lid IS NULL AND created<?',Date.now()-864e5);
  return {id:(await run('INSERT INTO images(uid,data,created) VALUES(?,?,?)',c.me.id,data,Date.now())).id};
 },
 async save(b,c){
  const cfg=await config(),old=b.id?await owned(c.me,b.id):null;need(!old||old.status!=='blocked','الإعلان موقوف من الإدارة');
  const v={title:str(b.title,3,70,'العنوان'),descr:str(b.descr,0,2000,'الوصف'),price:num(b.price,'السعر'),cat:b.cat,city:b.city,area:str(b.area,0,40,'المنطقة'),cond:b.cond,nego:b.nego?1:0,deliv:b.deliv?1:0,phone:phoneOf(b.phone),brand:str(b.brand,0,30,'الماركة'),model:str(b.model,0,30,'الموديل')};
  need(cfg.categories.includes(v.cat),'اختر القسم');need(cfg.cities.includes(v.city),'اختر المحافظة');need(['جديد','مستعمل'].includes(v.cond),'اختر الحالة');
  const search=norm([v.title,v.descr,v.cat,v.brand,v.model].join(' '));
  need(!cfg.banned.some(w=>norm(v.title+' '+v.descr).split(' ').some(x=>x===norm(w)||x==='ال'+norm(w))||(w.includes(' ')&&search.includes(norm(w)))),'الإعلان يحتوي منتجاً ممنوعاً');
  const images=[...new Set((Array.isArray(b.images)?b.images:[]).map(x=>num(x,'الصورة')))];need(images.length<=6,'الحد 6 صور');
  for(const i of images)need(await one('SELECT 1 AS x FROM images WHERE id=? AND uid=? AND (lid IS NULL OR lid=?)',i,c.me.id,old?old.id:-1),'صورة غير صالحة');
  if(!old){limit('post:'+c.me.id,10,864e5);
   if(!b.force){const dup=(await all("SELECT title FROM listings WHERE uid=? AND status='active'",c.me.id)).some(x=>norm(x.title)===norm(v.title));if(dup)fail('عندك إعلان فعال بنفس العنوان',{duplicate:true})}}
  const now=Date.now(),vals=[v.title,v.descr,v.price,v.cat,v.city,v.area,v.cond,v.nego,v.deliv,v.phone,v.brand,v.model,search,now];
  let id=old?.id;
  if(old){await run('UPDATE listings SET title=?,descr=?,price=?,cat=?,city=?,area=?,cond=?,nego=?,deliv=?,phone=?,brand=?,model=?,search=?,updated=? WHERE id=?',...vals,id);
   if(old.price!==v.price)for(const f of await all('SELECT uid FROM favorites WHERE lid=?',id))await notify(f.uid,`تغير سعر إعلان محفوظ: ${v.title} ← ${v.price} د.ع`,'#ad/'+id)}
  else{id=(await run('INSERT INTO listings(title,descr,price,cat,city,area,cond,nego,deliv,phone,brand,model,search,updated,uid,created,bumped) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',...vals,c.me.id,now,now)).id;await notify(c.me.id,'انتشر إعلانك: '+v.title,'#ad/'+id)}
  await run('DELETE FROM images WHERE lid=? AND id NOT IN (SELECT value FROM json_each(?))',id,JSON.stringify(images));
  for(let i=0;i<images.length;i++)await run('UPDATE images SET lid=?,pos=? WHERE id=?',id,i,images[i]);
  return {id};
 },
 async status(b,c){const l=await owned(c.me,b.id);need(l.status!=='blocked','الإعلان موقوف من الإدارة');need(['active','sold','paused'].includes(b.status),'حالة غير صحيحة');await run('UPDATE listings SET status=?,updated=? WHERE id=?',b.status,b.status==='active'?Date.now():l.updated,l.id);return {}},
 async remove(b,c){await remove(await owned(c.me,b.id));return {}},
 async fav(b,c){
  const id=num(b.id,'الإعلان');if((await run('DELETE FROM favorites WHERE uid=? AND lid=?',c.me.id,id)).changes)return {saved:false};
  need(await one("SELECT 1 AS x FROM listings WHERE id=? AND status<>'deleted'",id),'الإعلان غير موجود');await run('INSERT INTO favorites VALUES(?,?)',c.me.id,id);return {saved:true};
 },
 async mine(b,c){await expire();return {listings:await all(CARD+' WHERE l.uid=? ORDER BY l.id DESC LIMIT 200',c.me.id),favorites:await all(CARD+" JOIN favorites f ON f.lid=l.id WHERE f.uid=? AND l.status<>'deleted' LIMIT 200",c.me.id),payments:await all('SELECT service,amount,status,ref FROM payments WHERE uid=? ORDER BY id DESC LIMIT 50',c.me.id)}},
 async send(b,c){
  limit('msg:'+c.me.id,20,60000);const l=await one("SELECT id,uid,title FROM listings WHERE id=? AND status<>'deleted'",num(b.lid,'الإعلان'));need(l,'الإعلان غير موجود');
  const to=l.uid===c.me.id?num(b.to,'المستلم'):l.uid;need(to!==c.me.id,'لا تراسل نفسك');
  if(l.uid===c.me.id)need(await one('SELECT 1 AS x FROM messages WHERE lid=? AND sender=? AND receiver=?',l.id,to,c.me.id),'لا توجد محادثة');
  const body=str(b.body,1,600,'الرسالة');need(!await one('SELECT 1 AS x FROM messages WHERE sender=? AND receiver=? AND lid=? AND body=? AND created>?',c.me.id,to,l.id,body,Date.now()-30000),'أرسلت نفس الرسالة');
  await run('INSERT INTO messages(sender,receiver,lid,body,created) VALUES(?,?,?,?,?)',c.me.id,to,l.id,body,Date.now());await notify(to,'رسالة جديدة بخصوص: '+l.title,`#chat/${l.id}/${c.me.id}`);return {};
 },
 async threads(b,c){const m=c.me.id;return {items:await all('SELECT m.lid,u.id AS other,u.name,l.title,m.body,m.created,(SELECT COUNT(*) FROM messages x WHERE x.lid=m.lid AND x.sender=u.id AND x.receiver=? AND x.seen=0) AS unread FROM messages m JOIN users u ON u.id=CASE WHEN m.sender=? THEN m.receiver ELSE m.sender END JOIN listings l ON l.id=m.lid WHERE m.id IN (SELECT MAX(id) FROM messages WHERE sender=? OR receiver=? GROUP BY lid,CASE WHEN sender=? THEN receiver ELSE sender END) ORDER BY m.id DESC LIMIT 100',m,m,m,m,m)}},
 async thread(b,c){
  const lid=num(b.lid,'الإعلان'),o=num(b.other,'المستخدم'),m=c.me.id;await run('UPDATE messages SET seen=1 WHERE lid=? AND sender=? AND receiver=?',lid,o,m);
  return {title:(await one('SELECT title FROM listings WHERE id=?',lid))?.title,name:(await one('SELECT name FROM users WHERE id=?',o))?.name,items:(await all('SELECT sender,body,created,seen FROM messages WHERE lid=? AND ((sender=? AND receiver=?) OR (sender=? AND receiver=?)) ORDER BY id DESC LIMIT 100',lid,m,o,o,m)).reverse()};
 },
 async notes(b,c){const items=await all('SELECT text,link,created,seen FROM notes WHERE uid=? ORDER BY id DESC LIMIT 60',c.me.id);await run('UPDATE notes SET seen=1 WHERE uid=?',c.me.id);return {items}},
 async report(b,c){
  limit('rep:'+c.me.id,10,864e5);const lid=num(b.lid,'الإعلان'),reasons=['إعلان وهمي','سعر مضلل','منتج ممنوع','محتوى مخالف','احتيال أو محاولة خداع','إعلان مكرر'];need(reasons.includes(b.reason),'اختر السبب');
  need(await one('SELECT 1 AS x FROM listings WHERE id=?',lid),'الإعلان غير موجود');need(!await one("SELECT 1 AS x FROM reports WHERE uid=? AND lid=? AND status='open'",c.me.id,lid),'أبلغت عنه سابقاً');
  await run('INSERT INTO reports(uid,lid,reason,details,created) VALUES(?,?,?,?,?)',c.me.id,lid,b.reason,str(b.details,0,500,'التفاصيل'),Date.now());return {};
 },
 // الدفع: يبقى معلقاً إلى أن تتأكد الإدارة من وصول التحويل
 async order(b,c){
  const l=await owned(c.me,b.lid),s=(await config()).services[b.service];need(s,'خدمة غير معروفة');need(l.status==='active','الإعلان غير فعال');
  need(!await one("SELECT 1 AS x FROM payments WHERE lid=? AND service=? AND status='pending'",l.id,b.service),'عندك طلب قيد المراجعة');
  const ref=str(b.ref,4,60,'رقم العملية');need(!await one('SELECT 1 AS x FROM payments WHERE ref=?',ref),'رقم العملية مستخدم');
  await run('INSERT INTO payments(uid,lid,service,amount,ref,created) VALUES(?,?,?,?,?,?)',c.me.id,l.id,b.service,s.price,ref,Date.now());return {};
 }
};
const admin={
 async dashboard(b){
  const q=like(String(b.q||'').slice(0,50)),n=async s=>(await one(s)).n;
  return {stats:{users:await n('SELECT COUNT(*) AS n FROM users'),active:await n("SELECT COUNT(*) AS n FROM listings WHERE status='active'"),sold:await n("SELECT COUNT(*) AS n FROM listings WHERE status='sold'"),messages:await n('SELECT COUNT(*) AS n FROM messages'),revenue:await n("SELECT COALESCE(SUM(amount),0) AS n FROM payments WHERE status='success'")},
   users:await all("SELECT id,name,phone,city,status,verified,role,created,seen FROM users WHERE name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 50",q,q),
   listings:await all("SELECT id,title,price,status FROM listings WHERE title LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 50",q),
   reports:await all("SELECT r.id,r.lid,r.reason,r.details,l.title,u.name FROM reports r JOIN listings l ON l.id=r.lid JOIN users u ON u.id=r.uid WHERE r.status='open' LIMIT 100"),
   payments:await all('SELECT p.id,p.service,p.amount,p.status,p.ref,u.name,u.phone,l.title FROM payments p JOIN users u ON u.id=p.uid JOIN listings l ON l.id=p.lid ORDER BY (p.status=\'pending\') DESC,p.id DESC LIMIT 100')};
 },
 async userSet(b,c){
  const u=await one('SELECT * FROM users WHERE id=?',num(b.id,'المستخدم'));need(u&&u.role!=='admin','غير مسموح');
  if(b.field==='status'){need(c.me.role==='admin'||u.role==='user','غير مسموح');await run('UPDATE users SET status=? WHERE id=?',u.status==='active'?'blocked':'active',u.id);await run('DELETE FROM sessions WHERE uid=?',u.id)}
  else if(b.field==='verified')await run('UPDATE users SET verified=? WHERE id=?',u.verified?0:1,u.id);
  else{need(c.me.role==='admin'&&b.field==='role','غير مسموح');await run('UPDATE users SET role=? WHERE id=?',u.role==='mod'?'user':'mod',u.id)}
  return {};
 },
 async listingSet(b){
  const l=await one("SELECT * FROM listings WHERE id=? AND status<>'deleted'",num(b.id,'الإعلان'));need(l,'غير موجود');
  if(b.action==='delete')await remove(l);else{need(['blocked','active'].includes(b.action),'إجراء غير معروف');await run('UPDATE listings SET status=?,updated=? WHERE id=?',b.action,Date.now(),l.id)}
  await notify(l.uid,({delete:'تم حذف إعلانك المخالف: ',blocked:'تم رفض إعلانك: ',active:'تم تفعيل إعلانك: '})[b.action]+l.title);return {};
 },
 async resolve(b){const r=await one("SELECT * FROM reports WHERE id=? AND status='open'",num(b.id,'البلاغ'));need(r,'تمت معالجته');const reply=str(b.reply,2,400,'الرد');await run("UPDATE reports SET status='closed',reply=? WHERE id=?",reply,r.id);await notify(r.uid,'رد على بلاغك: '+reply);return {}}
};
const owner={
 async payment(b){
  const p=await one("SELECT * FROM payments WHERE id=? AND status='pending'",num(b.id,'العملية'));need(p&&['success','failed','cancelled'].includes(b.status),'تمت معالجتها');
  if(!(await run("UPDATE payments SET status=? WHERE id=? AND status='pending'",b.status,p.id)).changes)fail('تمت معالجتها');
  if(b.status==='success'){const s=(await config()).services[p.service],now=Date.now(),until=now+s.days*864e5;
   if(p.service==='bump')await run('UPDATE listings SET bumped=? WHERE id=?',now,p.lid);
   else await run(`UPDATE listings SET ${p.service==='home'?'home_until':'featured_until'}=? WHERE id=?`,until,p.lid)}
  await notify(p.uid,b.status==='success'?'تأكد الدفع وتفعلت الخدمة ✅':'لم يتم تأكيد عملية الدفع','#ad/'+p.lid);return {};
 },
 async settings(b){
  const list=v=>{v=String(v).split(/[\n،,]/).map(x=>x.trim()).filter(Boolean);need(v.length&&v.length<=100,'قائمة غير صالحة');return v};
  const cfg=await config();for(const k in cfg.services){cfg.services[k].price=num(b.prices?.[k],'السعر')}
  const areas={};for(const line of String(b.areas||'').slice(0,20000).split('\n')){const i=line.indexOf(':');if(i<0)continue;const names=line.slice(i+1).split(/[,،]/).map(x=>x.trim().slice(0,40)).filter(Boolean).slice(0,100);if(names.length)areas[line.slice(0,i).trim()]=names}
 for(const [k,v] of Object.entries({areas,categories:list(b.categories),cities:list(b.cities),banned:list(b.banned),services:cfg.services,payinfo:String(b.payinfo||'').slice(0,200)}))await run('INSERT INTO settings VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v',k,JSON.stringify(v));
  return {};
 },
 async broadcast(b){await run('INSERT INTO notes(uid,text,link,created) SELECT id,?,\'\',? FROM users',str(b.text,2,300,'النص'),Date.now());return {}}
};
// ---------- الخادم ----------
const APP=()=>globalThis.APP_HTML||fs.readFileSync(path.join(__dirname,'public/index.html'),'utf8');
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const HEAD={'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin'};
async function handle(req,res){
 const send=(code,type,body,extra={})=>{res.writeHead(code,{...HEAD,'Content-Type':type,...extra});res.end(body)};
 const json=(code,o)=>send(code,'application/json; charset=utf-8',JSON.stringify(o),{'Cache-Control':'no-store'});
 const url=new URL(req.url,'http://x'),ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',')[0];
 const cookie=n=>new RegExp('(?:^|; )'+n+'=([a-f0-9]+)').exec(req.headers.cookie||'')?.[1];
 const secure=req.headers['x-forwarded-proto']==='https'?'; Secure':'';
 if(req.method==='GET'){
  const img=/^\/img\/(\d+)$/.exec(url.pathname);
  if(img){const r=await one('SELECT data FROM images WHERE id=?',+img[1]);return r?send(200,'image/jpeg',Buffer.from(r.data,'base64'),{'Cache-Control':'public, max-age=86400'}):send(404,'text/plain','404')}
  if(url.pathname==='/sitemap.xml'){const base=(secure?'https://':'http://')+req.headers.host;return send(200,'application/xml','<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+(await all("SELECT id FROM listings WHERE status='active' ORDER BY id DESC LIMIT 5000")).map(l=>`<url><loc>${esc(base)}/ad/${l.id}</loc></url>`).join('')+'</urlset>')}
  const ad=/^\/ad\/(\d+)$/.exec(url.pathname);
  if(ad){const l=await one("SELECT id,title,descr,price,(SELECT id FROM images i WHERE i.lid=listings.id ORDER BY pos LIMIT 1) AS img FROM listings WHERE id=? AND status='active'",+ad[1]);
   const meta=l?`<title>${esc(l.title)} — أبيعها</title><meta name="description" content="${esc((l.price+' د.ع — '+l.descr).slice(0,160))}"><meta property="og:title" content="${esc(l.title)}"><script type="application/ld+json">${JSON.stringify({'@context':'https://schema.org','@type':'Product',name:l.title,description:l.descr||l.title,...(l.img?{image:(secure?'https':'http')+'://'+req.headers.host+'/img/'+l.img}:{}),offers:{'@type':'Offer',price:l.price,priceCurrency:'IQD',availability:'https://schema.org/InStock',itemCondition:'https://schema.org/'+(l.cond==='جديد'?'NewCondition':'UsedCondition')}}).replace(/</g,'\\u003c')}</script>${l.img?`<meta property="og:image" content="${secure?'https':'http'}://${esc(req.headers.host)}/img/${l.img}">`:''}`:'<title>أبيعها</title><meta name="robots" content="noindex">';
   return send(l?200:404,'text/html; charset=utf-8',APP().replace(/<title>.*?<\/title>/,()=>meta))}
  const file={'/icon.png':'image/png','/manifest.json':'application/manifest+json'};
  if(Object.hasOwn(file,url.pathname))return send(200,file[url.pathname],fs.readFileSync(path.join(__dirname,'public',url.pathname.slice(1))));
  return url.pathname==='/'?send(200,'text/html; charset=utf-8',APP()):send(404,'text/plain','404');
 }
 const name=url.pathname.slice(5);
 if(req.method!=='POST'||!url.pathname.startsWith('/api/')||!/^application\/json/.test(req.headers['content-type']||''))return json(404,{error:'غير موجود'});
 try{
  limit('all:'+ip,240,60000);
  let raw='';for await(const d of req){raw+=d;if(raw.length>450000)fail('الطلب كبير')}
  const token=cookie('s'),device=cookie('d')||crypto.randomBytes(12).toString('hex'),c={ip,device,token:token&&sha(token)};
  if(token)c.me=await one("SELECT u.* FROM sessions s JOIN users u ON u.id=s.uid WHERE s.token=? AND s.exp>? AND u.status='active'",c.token,Date.now());
  const own=o=>Object.hasOwn(o,name)&&o[name];
  let fn=own(open);
  if(!fn){need(c.me,'سجّل دخولك أولاً');fn=own(user);
   if(!fn){need(c.me.role!=='user','غير مسموح');fn=own(admin);if(!fn){need(c.me.role==='admin','غير مسموح');fn=own(owner)}}}
  need(fn,'غير موجود');
  const out=await fn(JSON.parse(raw||'{}')||{},c),set=[`d=${device}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure}`];
  if(c.me&&Date.now()-c.me.seen>6e5)await run('UPDATE users SET seen=? WHERE id=?',Date.now(),c.me.id);
  if(c.login){const t=crypto.randomBytes(32).toString('hex');await run('DELETE FROM sessions WHERE exp<?',Date.now());await run('INSERT INTO sessions VALUES(?,?,?)',sha(t),c.login,Date.now()+30*864e5);set.push(`s=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${secure}`)}
  if(c.logout)set.push('s=; Path=/; Max-Age=0');
  res.setHeader('Set-Cookie',set);json(200,out);
 }catch(e){if(!e.user)console.error(e);json(400,{error:e.user?e.message:'حدث خطأ، حاول مرة أخرى',...e.extra})}
}
async function init(){
 for(const s of SCHEMA.split(';'))await run(s);
 if(ADMIN_PHONE&&ADMIN_PASS&&!await one("SELECT 1 AS x FROM users WHERE role='admin'"))await run("INSERT INTO users(name,phone,pass,role,verified,created,seen) VALUES('المدير',?,?,'admin',1,?,?)",phoneOf(ADMIN_PHONE),hashPass(newPass(ADMIN_PASS)),Date.now(),Date.now());
}
module.exports={handle,init};
if(require.main===module)init().then(()=>http.createServer((q,r)=>handle(q,r).catch(e=>{console.error(e);r.writeHead(500);r.end()})).listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)))).catch(e=>{console.error(e);process.exit(1)});
