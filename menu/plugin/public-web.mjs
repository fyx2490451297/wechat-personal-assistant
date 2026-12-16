import {get} from 'node:https';
import {lookup} from 'node:dns';
import {isIP} from 'node:net';
import {networkInterfaces,homedir} from 'node:os';
import {createRequire} from 'node:module';
import {join} from 'node:path';

export function publicIP(ip){
  if(isIP(ip)!==4)return false;
  const [a,b,c]=ip.split('.').map(Number);
  return !(!a||a>=224||a===10||a===127||a===100&&b>=64&&b<=127||
    a===169&&b===254||a===172&&b>=16&&b<=31||
    a===192&&(b===168||b===0||b===88&&c===99)||
    a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}

export function safeURL(raw){
  const u=new URL(raw);
  if(raw.length>1500||u.protocol!=='https:'||u.port||u.username||u.password||
    !/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(u.hostname)||isIP(u.hostname)||
    /\.(local|localhost|internal|home|lan|arpa|onion|cpolar\.\w+)$/.test(u.hostname)||
    /(?:^|\/)(login|signin|sign-in|oauth2?|auth|logout|admin)(?:[/.]|$)/i.test(decodeURIComponent(u.pathname))||
    [...u.searchParams.keys()].some(k=>/pass|token|auth|code|secret|session|key|sign|cookie|ticket/i.test(k)))
    throw Error('blocked');
  u.hash='';
  return u;
}

function resolvePublic(host,opts,cb){
  lookup(host,{family:4,all:true},(err,rows)=>{
    if(err||!rows?.length)return cb(Error('dns'));
    const own=Object.values(networkInterfaces()).flat().map(x=>x.address);
    if(rows.some(r=>!publicIP(r.address)||own.includes(r.address)))return cb(Error('blocked'));
    cb(null,rows[0].address,4);
  });
}

// One direct TLS connection per hop. No proxy, cookies, credentials or second DNS resolution.
export async function readPublic(raw,kind='page',signal=AbortSignal.timeout(11000),hops=0){
  const url=safeURL(raw);
  const result=await new Promise((resolve,reject)=>{
    const req=get(url,{agent:false,family:4,lookup:resolvePublic,signal,
      headers:{'User-Agent':'FamilyReader/1.0','Accept-Encoding':'identity',Accept:'*/*'}},async res=>{
      try{
        const type=res.headers['content-type']||'';
        if([301,302,303,307,308].includes(res.statusCode)&&kind==='page'&&hops<3&&res.headers.location){
          const next=new URL(res.headers.location,url).href;
          res.destroy();return resolve({next});
        }
        const ok=kind==='page'?/^text\/(html|plain)\b/i:kind==='json'?/^application\/json/i:/xml|rss|text\/plain/i;
        if(res.statusCode!==200||!ok.test(type)||!['identity',undefined].includes(res.headers['content-encoding']))
          throw Error('response');
        const chunks=[];
        let size=0;
        for await(const part of res){
          if((size+=part.length)>1000000)throw Error('size');
          chunks.push(part);
        }
        const buf=Buffer.concat(chunks);
        const charset=/charset\s*=\s*["']?(gb2312|gbk|gb18030)/i.test(type+buf.subarray(0,1500).toString())?'gb18030':'utf-8';
        resolve({text:new TextDecoder(charset).decode(buf),url:url.href,type});
      }catch(e){res.destroy();reject(e);}
    });
    req.on('error',reject);
  });
  return result.next?readPublic(result.next,kind,signal,hops+1):result;
}

const runtime=createRequire(join(homedir(),'.local/lib/node_modules/openclaw/package.json'));
export const clean=s=>s.replace(/[\p{Cc}\p{Cf}]+/gu,' ').replace(/\s+/g,' ').trim();
export function article({text,type}){
  if(type.startsWith('text/plain'))return clean(text);
  const doc=runtime('parse5').parse(text);
  const parts=[[],[],[],[]],stack=[[doc,0]];
  while(stack.length){
    let [node,i]=stack.pop();
    const tag=node.tagName;
    if(tag==='input'&&node.attrs.some(a=>a.name==='type'&&a.value.toLowerCase()==='password'))throw Error('login');
    if(['script','style','footer','nav','aside','svg','noscript','template','iframe','button','select'].includes(tag)||
       node.attrs?.some(a=>a.name==='hidden'||a.name==='aria-hidden'&&a.value==='true'))continue;
    if(tag==='title')i=3;
    if(tag==='article')i=2;
    if(tag==='main'&&!i)i=1;
    if(node.nodeName==='#text')parts[i].push(node.value);
    for(let j=(node.childNodes?.length||0)-1;j>=0;j--)stack.push([node.childNodes[j],i]);
  }
  const [body,main,story,title]=parts.map(x=>clean(x.join(' ')));
  const content=story.length>100?story:main||story||body;
  if(content.length<20||/just a moment|验证码|人机验证|请登录后|captcha|enable javascript/i.test(title+content.slice(0,150)))throw Error('empty');
  return (title?title.slice(0,90)+'\n':'')+content;
}
