// يدمج صفحة الموقع داخل الدالة حتى تُخدم روابط الإعلانات /ad/123
const fs=require('fs'),path=require('path');
fs.mkdirSync(path.join(__dirname,'lib'),{recursive:true});
fs.writeFileSync(path.join(__dirname,'lib/html.js'),'globalThis.APP_HTML='+JSON.stringify(fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8'))+';\n');
