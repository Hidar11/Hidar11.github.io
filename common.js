const $=s=>document.querySelector(s);
const el=(t,p={},...c)=>{const e=Object.assign(document.createElement(t),p);e.append(...c);return e};
const safe=u=>/^https:\/\//i.test(u||'')?u:'';
