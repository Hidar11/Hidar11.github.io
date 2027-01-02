// يشغّل server.js كدالة على Netlify
let ready;
exports.handler=async event=>{
  const text=(statusCode,body)=>({statusCode,headers:{'Content-Type':'text/plain; charset=utf-8'},body});
  if(!process.env.TURSO_URL||!process.env.TURSO_TOKEN)return text(500,'أضف TURSO_URL و TURSO_TOKEN في إعدادات Netlify ثم أعد النشر');
  require('../lib/html.js');
  const {handle,init}=require('../../server.js');
  try{await (ready||=init())}catch(e){ready=null;console.error(e);return text(500,'تعذر الاتصال بقاعدة البيانات. راجع TURSO_URL و TURSO_TOKEN وكلمة سر المدير')}
  const url=new URL(event.rawUrl),headers={...event.headers};
  headers.host=url.host;headers['x-forwarded-proto']=url.protocol.slice(0,-1);
  headers['x-forwarded-for']=headers['x-nf-client-connection-ip']||'0.0.0.0';
  const body=event.body?Buffer.from(event.body,event.isBase64Encoded?'base64':'utf8').toString('utf8'):'';
  const req={method:event.httpMethod,url:url.pathname+url.search,headers,socket:{},async*[Symbol.asyncIterator](){if(body)yield body}};
  const set={};let status=200,out='';
  const res={setHeader:(k,v)=>{set[k]=v},writeHead:(code,h={})=>{status=code;Object.assign(set,h)},end:b=>{out=b??''}};
  await handle(req,res);
  const single={},multi={};for(const [k,v] of Object.entries(set))(Array.isArray(v)?multi:single)[k]=v;
  const binary=Buffer.isBuffer(out);
  return {statusCode:status,headers:single,multiValueHeaders:multi,body:binary?out.toString('base64'):String(out),isBase64Encoded:binary};
};
