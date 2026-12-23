import {memberQuery} from './member-query.mjs';
import {diagnostics} from './diagnostics.mjs';
import {dialogue} from './dialogue.mjs';
import {conversations} from './conversation.mjs';
import {propose,receiptFlow} from './actions.mjs';
import {notes} from './notes.mjs';
import {registerFamily} from './lookup.mjs';
import {direct} from './routing.mjs';
import {observe,registerWeb,remember} from './chat-web.mjs';
import {registerWeather} from './weather-chat.mjs';
import {web} from './web.mjs';
import {dashboard} from './dashboard.mjs';
import {assist,recipeWaiting} from './recipe-import.mjs';
import {recipes} from './recipes.mjs';
import {inventory} from './inventory.mjs';
import {meals,mealWaiting} from './meals.mjs';
import {fingerprint} from './members.mjs';
import {dirname} from 'node:path';
import {realpathSync} from 'node:fs';
import {identify,preference} from './members.mjs';
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

const DAY=86400000;
const weekdays='一二三四五六日';
const iso=t=>new Date(t).toISOString().slice(0,10);
const short=d=>Number(d.slice(5,7))+'月'+Number(d.slice(8))+'日';
const mealNames=['早餐','午餐','晚餐'];
const filters=[/早餐|早饭|早上/,/便当|午饭|午餐|中午|带饭/,/晚餐|晚饭|晚上|今晚/];

export function query(input, data, now=Date.now()){
  const q=input.normalize('NFKC').replace(/\s/g,'').replaceAll('星期','周').replaceAll('礼拜','周').replaceAll('周天','周日');
  if(!/菜单|便当|带饭|早餐|中餐|午餐|晚餐|[早午晚]饭|吃(什么|啥|哪)|^\/menu/.test(q)) return;
  if(/修改|改成|换成|删除|更新|写入|添加|取消|记账|扣减|新增|替换/.test(q)) return '菜单仅供查询，未做任何修改。';
  const today=Date.parse(iso(now+8*3600000));
  const first=Date.parse(data.start);
  const date=q.match(/(?:(\d{4})[-年/.])?(\d{1,2})[月./-](\d{1,2})(?:日|号)?/);
  const day=q.match(/(\d{1,2})[号日]/);
  const relative=q.match(/昨天|昨日|今天|今日|明天|明日|后天|今晚|明晚/);
  const week=q.match(/(下下|下|这|本|上)?周([一二三四五六日])?/);
  const help='可查 '+data.start+' 至 '+data.end+'。例如「'+short(data.start)+'晚餐吃什么」或「本周菜单」。';
  let target, all=false;
  if(date||day){
    const d=date?[date[1]||data.start.slice(0,4),date[2],date[3]]:[...data.start.slice(0,7).split('-'),day[1]];
    const key=d.map(x=>x.padStart(2,'0')).join('-');
    target=Date.parse(key);
    if(!Number.isFinite(target)||iso(target)!==key) return '日期无效。'+help;
  } else if(relative){
    target=today+DAY*({昨天:-1,昨日:-1,今天:0,今日:0,明天:1,明日:1,后天:2,今晚:0,明晚:1})[relative[0]];
  } else if(week){
    const shift=({下下:2,下:1,上:-1})[week[1]]||0;
    target=today+DAY*(shift*7-(new Date(today).getUTCDay()+6)%7+(week[2]?weekdays.indexOf(week[2]):0));
    all=!week[2];
  } else if(/菜单|^\/menu/.test(q)){target=first;all=true;}
  else target=today;
  const i=(target-first)/DAY;
  if(!(i>=0&&i<7)) return short(iso(target))+' 未收录。'+help;
  const wanted=filters.map(r=>r.test(q.replace('中餐','午餐').replace('明晚','晚上')));
  const meals=mealNames.filter((m,k)=>!wanted.some(Boolean)||wanted[k]);
  const out=[];
  for(let j=i;j<(all?7:i+1);j++){
    const date=iso(first+j*DAY);
    const lines=[short(date)+' 周'+weekdays[j]];
    for(const meal of meals){
      const dish=data.meals[meal][j];
      lines.push(meal+' · '+dish);
      if(all||dish==='待定') continue;
      if(meal==='早餐'&&data.breakfast) lines.push(data.breakfast.replace(/^早餐\s*/,''));
      const packed=k=>k>=1&&k<=4&&/周二[到至]周五午餐带前晚便当/.test(data.lunch)&&
        data.meals.午餐[k]===data.meals.晚餐[k-1]&&data.meals.午餐[k]!=='待定';
      if(meal==='午餐'&&packed(j)){
        lines.push('便当来自'+short(iso(first+(j-1)*DAY))+'晚餐，同一锅。');
        const extra=data.lunch.match(/周二[至到]周五午餐另配([^，。]+)/);
        if(extra) lines.push('另配'+extra[1]+'。');
      }
      if(meal==='晚餐'&&packed(j+1)) lines.push('留一份作'+short(iso(first+(j+1)*DAY))+'午餐便当。');
    }
    out.push(lines.join('\n'));
  }
  const stamp=Date.parse(data.updated);
  return out.join('\n\n')+'\n来源：Notion 菜单 · '+new Date(stamp+8*3600000).toISOString().slice(0,16).replace('T',' ')+
    (now-stamp>900000?'（缓存，可能已过期）':'');
}

export function authorized(event,ctx,owner){
  const sender=ctx.senderId||event.senderId||ctx.conversationId;
  return !!owner && !event.isGroup && ctx.channelId==='openclaw-weixin' && sender===owner;
}

export function inboundImage(msg){
  // OpenClaw removes legacy MediaPath/MediaType after normalizing channel media.
  const media=msg.media?.length?msg.media:(msg.MediaPaths?.length?msg.MediaPaths:[msg.MediaPath])
    .filter(Boolean).map((path,i)=>({path,contentType:msg.MediaTypes?.[i]||msg.MediaType}));
  const photo=media.find(m=>m.kind==='image'||m.contentType?.startsWith('image/')||
    ((!m.contentType||m.contentType==='application/octet-stream')&&/\.(?:jpe?g|png|webp)$/i.test(m.path||'')));
  if(photo)return {path:photo.path,count:media.length};
}

export default {
  id:'family-menu',name:'Family Menu',
  register(api){
    const receipt=receiptFlow();
    const begin=conversations();
    const trace=diagnostics(api);
    const registration={factories:trace.factories,memberQuery:memberQuery(api,trace.factories),registerTool:trace.registerTool,config:api.config,logger:api.logger,
      on:(event,fn)=>api.on(event,fn)};
    const open=dialogue(registration,undefined,undefined,trace.final);
    registerFamily(registration,query,begin.recent);
    registerWeather(registration);
    registerWeb(registration);
    api.logger.info('menu: registering reply_dispatch');
    api.on('reply_dispatch',(event,delivery)=>{
      const msg=event.ctx;
      if(msg?.Provider!=='openclaw-weixin'||msg.ChatType!=='direct') return;
      const root=join(homedir(),'.openclaw');
      const input=msg.RawBody||msg.Body||'';
      let flow,log=()=>{};
      const measure=async task=>{
        const start=Date.now();
        try{const value=await task();log('model_ok',null,Date.now()-start);return value;}
        catch(e){log('model_error',null,Date.now()-start);throw e;}
      };
      const send=text=>{
        if(delivery.abortSignal?.aborted||event.suppressUserDelivery){
          log('suppressed');
          flow?.disarm();
          api.logger.warn('menu: delivery suppressed');
          return {handled:true,queuedFinal:false,counts:delivery.dispatcher.getQueuedCounts()};
        }
        let queuedFinal;
        try{queuedFinal=delivery.dispatcher.sendFinalReply({text});}
        finally{if(!queuedFinal)flow?.disarm();}
        log(queuedFinal?'queued':'failed');
        delivery.recordProcessed(queuedFinal?'completed':'error',{reason:'menu_lookup'});
        delivery.markIdle('menu_lookup');
        return {handled:true,queuedFinal,counts:delivery.dispatcher.getQueuedCounts()};
      };
      let reply;
      try{
        const member=identify(root,msg,msg.SessionKey||event.sessionKey);
        if(!member){
          api.logger.warn('family: rejected identity or route');
          reply='身份或会话未通过验证，请联系家庭管理员。';
        }else{
          const scope={agentId:member,sessionKey:msg.SessionKey||event.sessionKey};
          open(scope);
          observe(scope,input);
          const photo=inboundImage(msg);
          log=trace.start(scope,!!photo);
          const image=photo?async prompt=>{
            if(photo.count!==1)throw Error('one photo at a time');
            const filePath=realpathSync(photo.path);
            const inbound=join(root,'media','inbound');
            const folder=dirname(filePath);
            if(folder!==inbound&&!(dirname(folder)===join(inbound,'openclaw-weixin-quotes')&&
              folder.endsWith('-'+fingerprint(msg.AccountId).slice(0,16))))throw Error('wrong media owner');
            const [provider,model]=api.config.agents.defaults.model.primary.split('/');
            return (await measure(()=>api.runtime.mediaUnderstanding.describeImageFileWithModel({
              cfg:api.config,agentId:member,filePath,prompt,provider,model,timeoutMs:90000
            }))).text;
          }:undefined;
          const estimate=async (content,purpose='personal meal preview')=>(await measure(()=>api.runtime.llm.complete({
            purpose,messages:[{role:'user',content}],
            signal:AbortSignal.timeout(purpose==='family recipe preview'?90000:60000)
          }))).text;
          const mid=msg.MessageSidFull||msg.MessageSid;
          const step=receipt({sessionKey:scope.sessionKey,input,photo,mid,busy:()=>{
            if(recipeWaiting(root,member))return '还在等待菜谱截图，请先发「取消导入菜谱」，再发「拍照入库」。';
            if(mealWaiting(root,member))return '还在等待记餐照片，请先发「取消记餐」，再发「拍照入库」。';
          }});
          flow=begin({root,member,sessionKey:scope.sessionKey,mid,input,image,photo,
            explicitReceipt:step?.receipt,log:entry=>api.logger.info("family: image "+entry),
            waiting:!!step||!!photo&&(recipeWaiting(root,member)||mealWaiting(root,member)),
            stock:text=>inventory(member,mid,text),
            recipe:(text,origins)=>recipes(member,mid,text,origins),
            meal:(text,getImage)=>meals({root,agent:member,input:text,image:getImage,estimate,mid}),
            importCard:getImage=>assist({root,actor:member,mid,input:'图片导入菜谱',image:getImage}),
            complete:text=>estimate(text,'inventory draft edit')});
          if(step?.reply&&flow.reply===undefined)return send(step.reply);
          if(flow.reply!==undefined){
            log('routed',photo?'photo':'local');
            if(flow.reply instanceof Promise)return flow.reply.then(text=>text?send(text):undefined,
              ()=>send('未能完成图片或草稿处理，请核对记录后再试。'));
            return send(flow.reply);
          }
          const route=direct(input,!!photo);
          if(route)log('routed',route);
          if(!step?.receipt)reply=dashboard(member,input)??preference(root,member,input,mid)??notes(root,member,input,mid);
          if(!reply&&mid){
            reply=propose({input:step?.receipt?'拍照入库':input,image,
              send:flow.stock});
          }
          if(reply&&!route)log('routed','local');
          if(!reply){
            switch(route){
              case 'menu':
                reply=query(input,readJson('/var/lib/wechat-menu/week.json'));
                break;
              case 'web':
                reply=web(member,input,undefined,links=>remember(scope,links));
                break;
              case 'stock':
                reply=flow.stock(input);
                break;
              case 'recipe':
              case 'photo':
              case 'meal':
                reply=assist({root,actor:member,mid,input,image,complete:content=>estimate(content,'family recipe preview')});
                if(!reply&&route==='recipe')reply=recipes(member,mid,input);
                if(reply)reply=Promise.resolve(reply).then(text=>flow.track(text,'菜谱'));
                if(!reply&&route!=='recipe')reply=Promise.resolve(meals({root,agent:member,input,image,estimate,mid,
                  menu:()=>readJson('/var/lib/wechat-menu/week.json')})).then(text=>flow.track(text,'记餐'));
                break;
            }
          }
          if(reply instanceof Promise)return reply.then(text=>text?send(text):undefined,()=>send('操作结果未知，请核对原始记录，勿重复提交。'));
          if(!reply){
            if(mid&&!photo&&!step&&flow.stage&&!event.suppressUserDelivery&&!delivery.abortSignal?.aborted)
              open(scope,flow,input);
            log('routed','agent');
          }
        }
      }catch{
        log('failed');
        api.logger.warn('family: lookup unavailable');
        reply='家庭服务暂不可用，请稍后再试。';
      }
      if(reply) return send(reply);
    });
  }
};
