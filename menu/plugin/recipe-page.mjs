import {get} from 'node:https';
import {lookup} from 'node:dns';

export function publicRecipe(input){
  const link=input.trim();
  if(!/^https:\/\/(?:www\.xiachufang\.com\/recipe\/\d{1,12}\/?|www\.douguo\.com\/cookbook\/\d{1,12}\.html)$/.test(link))
    throw Error('unsupported recipe URL');
  return link;
}

// Resolve only the two recipe hosts, pin the selected address and never follow redirects.
function publicAddress(host,options,callback){
  lookup(host,{family:4},(err,ip)=>{
    if(err)return callback(err);
    const [a,b]=ip.split('.').map(Number);
    if(!a||a>=224||[10,127].includes(a)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||
       (a===192&&[0,168].includes(b))||(a===100&&b>=64&&b<=127)||(a===198&&[18,19].includes(b)))
      return callback(Error('not public'));
    callback(null,ip,4);
  });
}

export function pageText(html){
  const body=html.replace(/<(script|style|noscript|svg|nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
    .replace(/<!--[\s\S]*?-->/g,' ').replace(/<[^>]{0,4096}>/g,' ')
    .replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').trim();
  if(!/(食材|用料|原料)/.test(body)||!/(步骤|做法)/.test(body))throw Error('no recipe');
  return body.split(/上传你做的|参照这个菜谱|发布于|全部评论|菜谱创建时间/)[0].slice(0,7500);
}

export function readPage(input){
  const link=publicRecipe(input);
  return new Promise((resolve,reject)=>{
    const req=get(link,{agent:false,family:4,lookup:publicAddress,signal:AbortSignal.timeout(10000),
      headers:{Accept:'text/html','User-Agent':'FamilyRecipeReader/1.0'}},async res=>{
      try{
        if(res.statusCode!==200||!/^text\/html/i.test(res.headers['content-type']||''))throw Error('response');
        const chunks=[];
        let size=0;
        for await(const part of res){
          if((size+=part.length)>1200000)throw Error('large page');
          chunks.push(part);
        }
        resolve(pageText(Buffer.concat(chunks).toString('utf8')));
      }catch(error){res.destroy();reject(error);}
    });
    req.on('error',reject);
  });
}
