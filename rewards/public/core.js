// منطق المنصة: نفس الملف يشتغل على السيرفر وبالنسخة التجريبية
(function(g){
const TASKS=[['👋 عرّفنا بنفسك','اكتب اسمك الأول ومحافظتك.',20,'سهلة'],['💡 اقترح ميزة','اكتب فكرة تحسّن التطبيق (سطرين على الأقل).',50,'إبداعية'],['📝 استبيان سريع','شنو أكثر جائزة تتمنى نضيفها؟ وليش؟',40,'استطلاعات'],['📖 اقرأ الشروط','اقرأ صفحة الشروط واكتب أهم نقطة بأسلوبك.',30,'سهلة'],['💰 نصيحة ادخار','شارك نصيحة ادخار جربتها بنفسك.',40,'مجتمع'],['🐞 بلّغ عن خلل','وجدت خطأ بالموقع؟ صفه بالتفصيل.',60,'إبداعية'],['🏪 دليل محلات','رشّح محلاً يستحق يكون راعياً واذكر السبب.',70,'مجتمع'],['🗣️ رأيك يهمنا','شنو عجبك وشنو ما عجبك؟',35,'استطلاعات'],['🧠 سؤال: العاصمة','ما هي عاصمة العراق؟',10,'أسئلة','بغداد'],['🔢 سؤال: حساب','كم يساوي 15 × 4؟',10,'أسئلة','60'],['🌊 سؤال: أنهار','نهر يبدأ بحرف الدال ويمر ببغداد؟',10,'أسئلة','دجلة'],['🪐 سؤال: فلك','أكبر كوكب في المجموعة الشمسية؟',15,'أسئلة','المشتري']];
const REWARDS=[['☕ قسيمة مقهى',300],['📱 رصيد موبايل',600],['🛍️ خصم متجر',200],['⭐ عرض المشتركين',250,true]];
function fresh(){const d={seq:100,users:[],sessions:{},claims:[],redeems:[],pays:[],ledger:[],tickets:[],finance:[],campaigns:[],notes:[],logins:[],settings:{dailyCap:300,refBonus:50,refNeed:3,minRedeem:100}};
 d.tasks=TASKS.map((t,i)=>({id:i+1,title:t[0],descr:t[1],points:t[2],cat:t[3],answer:t[4]||'',active:true}));
 d.rewards=REWARDS.map((r,i)=>({id:i+20,title:r[0],cost:r[1],subs:!!r[2]}));return d}
const day=(t=Date.now())=>new Date(t+3*36e5).toISOString().slice(0,10);
const norm=v=>String(v).trim().replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/[٠-٩]/g,c=>'٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/^(نهر|كوكب) /,'');
const fail=m=>{throw Object.assign(Error(m),{user:true})};
const need=(c,m)=>{if(!c)fail(m)};
const str=(v,max=300)=>{v=String(v??'').trim();need(v&&v.length<=max,'حقل ناقص أو طويل');return v};
const int=v=>{v=Number(v);need(Number.isInteger(v)&&v>0&&v<1e8,'رقم غير صحيح');return v};

// إضافة الحقول الجديدة للبيانات القديمة مرة واحدة
function migrate(db){
 if(db.v>=2)return;db.v=2;Object.assign(db.settings,{tapXp:10,tapLimit:100});
 [[5000,'2,500'],[10000,'5,000'],[20000,'10,000'],[50000,'25,000'],[100000,'50,000']].forEach(([cost,v])=>db.rewards.push({id:++db.seq,title:'💵 مكافأة '+v+' د.ع',cost,subs:false}));
}
// صندوق المكافآت: حصة من الإيراد المسجل ناقص المكافآت المالية المطلوبة
const pool=db=>Math.floor(db.finance.filter(f=>f.type==='revenue').reduce((n,f)=>n+f.amount,0)*db.settings.rewardShare/100)-db.redeems.filter(r=>r.status!=='rejected').reduce((n,r)=>n+(r.money||0),0);
async function api(db,ctx,route,b,env){
 migrate(db);
 if(db.v<3){db.v=3;Object.assign(db.settings,{rewardShare:50,tapReward:1});db.rewards.forEach(r=>{if(r.title.startsWith('💵'))r.money=r.cost/2})}
 const id=()=>++db.seq,now=Date.now(),user=i=>db.users.find(u=>u.id===i);
 const note=(uid,text)=>{db.notes.unshift({id:id(),uid,text,at:now,read:false});let n=0;db.notes=db.notes.filter(x=>x.uid!==uid||++n<=40)};
 const log=(u,amount,reason)=>{db.ledger.unshift({id:id(),uid:u.id,amount,reason,at:now});note(u.id,(amount>0?'+':'')+amount+' نقطة — '+reason)};
 const earn=(u,n,why)=>{u.points+=n;u.earned+=n;log(u,n,why)};
 const flag=(u,why)=>{if(!u.flags.includes(why))u.flags.push(why)};

 if(route==='register'||route==='login'){
  const name=str(b.name,30),pass=str(b.pass,100);let u=db.users.find(x=>x.name===name);
  if(route==='register'){
   need(pass.length>=8,'كلمة السر 8 أحرف على الأقل');need(!u,'الاسم مستخدم');
   const ref=String(b.ref||'').trim().toUpperCase(),by=ref&&db.users.find(x=>'NQ'+x.id===ref);need(!ref||by,'رمز الإحالة غير صحيح');
   u={id:id(),name,pass:await env.hash(name,pass),role:b.business?'business':'user',points:0,earned:0,streak:0,lastDay:'',created:now,lastLogin:0,sub:0,refBy:by?.id||0,refPaid:false,device:ctx.device,frozen:false,flags:[],fails:0,lock:0};
   if(db.users.some(x=>x.device===ctx.device))flag(u,'جهاز مكرر');db.users.push(u);
  }else{
   need(!u||u.lock<now,'محاولات كثيرة، انتظر 10 دقائق');
   const ok=u&&await env.verify(name,pass,u.pass);db.logins.unshift({name,ok:!!ok,at:now});db.logins.length=Math.min(db.logins.length,300);
   if(!ok){if(u&&++u.fails>=8){u.lock=now+6e5;u.fails=0}return {error:'الاسم أو كلمة السر خطأ'}}
  }
  u.fails=0;u.lastLogin=now;return {uid:u.id};
 }
 if(route==='logout')return {uid:null};
 const me=user(ctx.uid);need(me,'سجّل دخولك');
 const admin=me.role==='admin'||(env.demo&&me.role!=='business'),staff=admin||me.role==='staff',sub=me.sub>now;
 const camp=t=>t.campaign&&db.campaigns.find(c=>c.id===t.campaign);
 const open=t=>t.active&&(!t.campaign||camp(t)?.status==='active');
 // نقاط المهام اليوم (المقبولة والمعلقة) للحد اليومي
 const today=()=>db.claims.filter(c=>c.uid===me.id&&c.status!=='rejected'&&day(c.at)===day()).reduce((n,c)=>n+c.points,0);
 const approve=c=>{const u=user(c.uid),t=db.tasks.find(x=>x.id===c.task),cp=t&&camp(t);
  if(cp){need(cp.spent+c.points<=cp.budget,'ميزانية الحملة خلصت');cp.spent+=c.points;if(cp.spent+t.points>cp.budget){cp.status='ended';note(cp.biz,'خلصت ميزانية حملتك: '+cp.title)}}
  c.status='approved';earn(u,c.points,'مهمة: '+c.title);
  if(u.bonusDay!==day()&&db.claims.filter(x=>x.uid===u.id&&x.status==='approved'&&day(x.at)===day()).length>=5){u.bonusDay=day();earn(u,200,'أكملت 5 مهام اليوم')}
  const ref=u.refBy&&user(u.refBy);
  if(ref&&!u.refPaid&&db.claims.filter(x=>x.uid===u.id&&x.status==='approved').length>=db.settings.refNeed){
   u.refPaid=true;if(ref.device===u.device||u.flags.length)flag(ref,'إحالة مشبوهة: '+u.name);else earn(ref,db.settings.refBonus,'إحالة: '+u.name)}
 };

 if(route==='state'){
  const mine=a=>a.filter(x=>x.uid===me.id),sum=a=>a.reduce((n,x)=>n+x,0),people=db.users.filter(u=>u.role==='user');
  const week=u=>sum(db.ledger.filter(l=>l.uid===u.id&&l.amount>0&&l.at>now-7*864e5&&!l.reason.startsWith('إرجاع')).map(l=>l.amount));
  const out={pool:Math.max(0,pool(db)),me:{xp:me.xp||0,taps:me.tapDay===day()?me.taps:0,name:me.name,role:me.role,admin,staff,points:me.points,earned:me.earned,streak:me.lastDay>=day(now-864e5)?me.streak:0,claimedToday:me.lastDay===day(),sub:sub?day(me.sub):null,code:'NQ'+me.id,frozen:me.frozen,invited:db.users.filter(u=>u.refBy===me.id).length,today:today()},
   settings:db.settings,
   tasks:db.tasks.filter(t=>open(t)||mine(db.claims).some(c=>c.task===t.id)).map(t=>({id:t.id,title:t.title,descr:t.descr,points:t.points,cat:t.cat,quiz:!!t.answer,sponsor:camp(t)?user(camp(t).biz)?.name:'',status:mine(db.claims).find(c=>c.task===t.id)?.status})),
   rewards:db.rewards,redeems:mine(db.redeems),payment:mine(db.pays)[0]||null,ledger:mine(db.ledger).slice(0,100),tickets:mine(db.tickets),notes:mine(db.notes),
   wallet:{pending:sum(mine(db.claims).filter(c=>c.status==='pending').map(c=>c.points)),used:sum(mine(db.redeems).filter(x=>x.status!=='rejected').map(x=>x.cost)),cancelled:sum(mine(db.redeems).filter(x=>x.status==='rejected').map(x=>x.cost))},
   top:people.map(u=>({name:u.name,all:u.earned,week:week(u)})).sort((a,b)=>b.all-a.all).slice(0,20),
   offers:db.campaigns.filter(c=>c.status==='active').map(c=>({store:user(c.biz)?.name,title:c.title,descr:c.descr,coupon:mine(db.claims).some(x=>x.status==='approved'&&db.tasks.find(t=>t.id===x.task)?.campaign===c.id)?c.coupon:''}))};
  if(me.role==='business')out.campaigns=db.campaigns.filter(c=>c.biz===me.id).map(c=>{const cl=db.claims.filter(x=>db.tasks.find(t=>t.id===x.task)?.campaign===c.id);return {...c,users:cl.length,done:cl.filter(x=>x.status==='approved').length}});
  if(staff){
   const who=i=>user(i)?.name||'محذوف';
   out.queue={claims:db.claims.filter(c=>c.status==='pending').map(c=>({id:c.id,text:who(c.uid)+' — '+c.title+' — '+c.proof+(db.claims.some(x=>x.uid!==c.uid&&x.task===c.task&&x.proof===c.proof)?' ⚠️ إجابة مكررة':'')}))};
   out.openTickets=db.tickets.filter(t=>!t.reply).map(t=>({id:t.id,text:who(t.uid)+' — '+t.type+': '+t.body}));
  }
  if(admin){
   const who=i=>user(i)?.name||'محذوف',money=t=>sum(db.finance.filter(f=>f.type===t).map(f=>f.amount));
   Object.assign(out.queue,{redeems:db.redeems.filter(r=>r.status==='pending').map(r=>({id:r.id,text:who(r.uid)+' — '+r.title+(user(r.uid)?.flags.length?' ⚠️':'')})),pays:db.pays.filter(p=>p.status==='pending').map(p=>({id:p.id,text:who(p.uid)+' — رقم العملية: '+p.ref})),campaigns:db.campaigns.filter(c=>c.status==='pending').map(c=>({id:c.id,text:who(c.biz)+' — '+c.title+' — '+c.descr+' — ميزانية '+c.budget+' نقطة'}))});
   out.users=db.users.map(u=>({id:u.id,name:u.name,role:u.role,points:u.points,created:u.created,lastLogin:u.lastLogin,frozen:u.frozen,flags:u.flags}));
   out.logins=db.logins.slice(0,20);out.allTasks=db.tasks.map(t=>({id:t.id,title:t.title,points:t.points,active:t.active}));
   out.stats={users:people.length,active:people.filter(u=>u.lastLogin>now-7*864e5).length,biz:db.users.filter(u=>u.role==='business').length,granted:sum(db.ledger.filter(l=>l.amount>0&&!l.reason.startsWith('إرجاع')).map(l=>l.amount)),redeemed:sum(db.redeems.filter(r=>r.status==='approved').map(r=>r.cost))};
   out.money={revenue:money('revenue'),rewards:money('rewards'),operating:money('operating')};
  }
  return {data:out};
 }
 if(route==='daily'){need(me.role!=='business','للمستخدمين فقط');need(me.lastDay!==day(),'استلمت مكافأة اليوم، ارجع باچر');me.streak=me.lastDay===day(now-864e5)?me.streak+1:1;me.lastDay=day();const bonus=[10,20,30,50,75,100,200][(me.streak-1)%7];earn(me,bonus,'المكافأة اليومية');return {data:{bonus}}}
 if(route==='tap'){
  need(me.role!=='business','للمستخدمين فقط');if(me.tapDay!==day()){me.tapDay=day();me.taps=0}
  need(now-(me.lastTap||0)>=900,'على كيفك، التكبيس سريع');me.lastTap=now;
  const n=Math.min(int(b.n),20,db.settings.tapLimit-me.taps);need(n>0,'خلصت تكبيسات اليوم، ارجع باچر');
  const before=Math.floor(me.taps/10);me.taps+=n;me.xp=(me.xp||0)+n*db.settings.tapXp;
  // كل 10 كبسات تعطي نقاط مكافآت ما دام الصندوق بيه رصيد
  const bonus=pool(db)>0?(Math.floor(me.taps/10)-before)*db.settings.tapReward:0;
  if(bonus){me.points+=bonus;me.earned+=bonus;db.ledger.unshift({id:id(),uid:me.id,amount:bonus,reason:'مكافأة التكبيس',at:now})}
  return {data:{taps:me.taps,xp:me.xp,points:me.points,bonus}};
 }
 if(route==='claim'){
  need(me.role!=='business','للمستخدمين فقط');const t=db.tasks.find(x=>x.id===b.id);need(t&&open(t),'المهمة متوقفة');
  const proof=str(b.proof),old=db.claims.find(c=>c.uid===me.id&&c.task===t.id);need(!old||old.status==='rejected','سبق وأرسلتها');
  need(today()+t.points<=db.settings.dailyCap,'وصلت الحد اليومي للنقاط، ارجع باچر');
  if(t.answer&&norm(proof)!==norm(t.answer))fail('إجابة غير صحيحة، حاول مرة ثانية');
  if(db.claims.filter(c=>c.uid===me.id&&c.at>now-6e4).length>=6){flag(me,'سرعة غير طبيعية');me.frozen=true}
  db.claims=db.claims.filter(c=>c!==old);const c={id:id(),uid:me.id,task:t.id,title:t.title,points:t.points,proof,status:'pending',at:now};db.claims.unshift(c);
  if(t.answer){approve(c);return {data:{auto:true}}}return {data:{}};
 }
 if(route==='redeem'){const r=db.rewards.find(x=>x.id===b.id);need(r,'الجائزة غير موجودة');need(!me.frozen,'حسابك مجمّد للمراجعة، افتح تذكرة اعتراض');need(!r.subs||sub,'للمشتركين فقط');need(r.cost>=db.settings.minRedeem,'أقل من الحد الأدنى');need(me.points>=r.cost,'نقاطك لا تكفي');need(!r.money||pool(db)>=r.money,'صندوق المكافآت ما يكفي حالياً، نقاطك محفوظة');
  me.points-=r.cost;db.redeems.unshift({id:id(),uid:me.id,money:r.money||0,title:r.title,cost:r.cost,status:'pending'});log(me,-r.cost,'استبدال: '+r.title);return {data:{}}}
 if(route==='pay'){need(!db.pays.some(p=>p.uid===me.id&&p.status==='pending'),'عندك طلب قيد المراجعة');const ref=str(b.ref,60);need(!db.pays.some(p=>p.ref===ref),'رقم العملية مستخدم');db.pays.unshift({id:id(),uid:me.id,ref,status:'pending'});return {data:{}}}
 if(route==='ticket'){need(db.tickets.filter(t=>t.uid===me.id&&!t.reply).length<5,'تذاكر مفتوحة كثيرة');db.tickets.unshift({id:id(),uid:me.id,type:str(b.type,40),body:str(b.body,600),reply:null});return {data:{}}}
 if(route==='read'){db.notes.forEach(n=>{if(n.uid===me.id)n.read=true});return {data:{}}}
 if(route==='deleteAccount'){need(me.role!=='admin','لا يمكن حذف الأدمن');need(await env.verify(me.name,str(b.pass,100),me.pass),'كلمة السر خطأ');
  for(const k of ['claims','redeems','pays','ledger','tickets','notes'])db[k]=db[k].filter(x=>x.uid!==me.id);
  db.logins=db.logins.filter(x=>x.name!==me.name);db.campaigns.forEach(c=>{if(c.biz===me.id)c.status='ended'});db.users=db.users.filter(u=>u!==me);
  for(const s in db.sessions)if(db.sessions[s].uid===me.id)delete db.sessions[s];return {uid:null}}
 if(route==='campaign'){need(me.role==='business','لحسابات الشركات فقط');const points=int(b.points),budget=int(b.budget);need(budget>=points,'الميزانية أقل من قيمة المهمة');
  db.campaigns.unshift({id:id(),biz:me.id,title:str(b.title,60),descr:str(b.descr),points,budget,spent:0,coupon:String(b.coupon||'').trim().slice(0,40),status:'pending'});return {data:{}}}
 if(route==='stopCampaign'){const c=db.campaigns.find(x=>x.id===b.id&&(x.biz===me.id||admin));need(c,'غير موجودة');c.status='ended';return {data:{}}}

 need(staff,'غير مسموح');
 if(route==='reply'){const t=db.tickets.find(x=>x.id===b.id);need(t,'غير موجودة');t.reply=str(b.reply,600);note(t.uid,'رد الدعم على تذكرتك');return {data:{}}}
 if(route==='review'){
  need(b.kind==='claims'||admin,'غير مسموح');need(['claims','redeems','pays','campaigns'].includes(b.kind),'نوع غير معروف');
  const x=db[b.kind].find(i=>i.id===b.id);need(x&&x.status==='pending','تمت مراجعته');
  if(b.kind==='claims'){if(b.ok)approve(x);else{x.status='rejected';note(x.uid,'انرفضت مهمة: '+x.title)}}
  else if(b.kind==='campaigns'){x.status=b.ok?'active':'rejected';if(b.ok){db.tasks.push({id:id(),title:'📣 '+x.title,descr:x.descr,points:x.points,cat:'عروض',answer:'',active:true,campaign:x.id});db.users.forEach(u=>u.role==='user'&&note(u.id,'حملة جديدة: '+x.title))}note(x.biz,(b.ok?'انقبلت':'انرفضت')+' حملتك: '+x.title)}
  else{x.status=b.ok?'approved':'rejected';const u=user(x.uid);
   if(b.kind==='redeems'){if(b.ok)note(u.id,'انقبل طلبك: '+x.title);else{u.points+=x.cost;log(u,x.cost,'إرجاع: '+x.title)}}
   else{if(b.ok)u.sub=Math.max(u.sub,now)+30*864e5;note(u.id,b.ok?'تفعّل اشتراكك':'انرفض طلب الاشتراك')}}
  return {data:{}};
 }
 need(admin,'غير مسموح');
 const target=()=>{const u=user(b.id);need(u&&u.role!=='admin'&&u!==me,'غير مسموح');return u};
 if(route==='freeze'){const u=target();u.frozen=!u.frozen;if(!u.frozen)u.flags=[];note(u.id,u.frozen?'تجمّد حسابك للمراجعة':'انفك تجميد حسابك')}
 else if(route==='role'){const u=target();need(u.role!=='business','حساب شركة');u.role=u.role==='staff'?'user':'staff'}
 else if(route==='addTask')db.tasks.push({id:id(),title:str(b.title,60),descr:str(b.descr),points:int(b.points),cat:str(b.cat||'سهلة',20),answer:String(b.answer||'').trim().slice(0,60),active:true});
 else if(route==='toggleTask'){const t=db.tasks.find(x=>x.id===b.id);need(t,'غير موجودة');t.active=!t.active}
 else if(route==='addReward')db.rewards.push({id:id(),title:str(b.title,60),cost:int(b.cost),subs:!!b.subs,money:b.money?int(b.money):0});
 else if(route==='delReward')db.rewards=db.rewards.filter(r=>r.id!==b.id);
 else if(route==='settings'){for(const k in db.settings)db.settings[k]=int(b[k]);need(db.settings.rewardShare<=100,'النسبة لا تتجاوز 100')}
 else if(route==='addMoney'){need(['revenue','rewards','operating'].includes(b.type),'نوع غير معروف');db.finance.push({type:b.type,amount:int(b.amount),note:str(b.note,100),at:now})}
 else if(route==='backup')return {data:{...db,sessions:{},users:db.users.map(({pass,...u})=>u)}};
 else fail('غير موجود');
 return {data:{}};
}
g.Core={fresh,api};if(typeof module!=='undefined')module.exports=g.Core;
})(typeof window!=='undefined'?window:globalThis);
