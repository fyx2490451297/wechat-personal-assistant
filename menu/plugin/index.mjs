import {handleTurn} from './orchestrator.mjs';
import {memberQuery} from './member-query.mjs';
import {diagnostics} from './diagnostics.mjs';
import {dialogue} from './dialogue.mjs';
import {sessionState} from './session-state.mjs';
import {registerFamily} from './lookup.mjs';
import {observe,registerWeb} from './chat-web.mjs';
import {registerWeather} from './weather-chat.mjs';
import {fingerprint} from './members.mjs';
import {dirname} from 'node:path';
import {realpathSync} from 'node:fs';
import {identify} from './members.mjs';
import {homedir} from 'node:os';
import {join} from 'node:path';

import {query} from './menu-query.mjs';
export {query};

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
    const {context,receipt,begin}=sessionState;
    const {traces,turns}=context;
    const trace=diagnostics(api,Date.now,traces);
    const registration={factories:trace.factories,memberQuery:memberQuery(api,trace.factories),registerTool:trace.registerTool,config:api.config,logger:api.logger,
      on:(event,fn)=>api.on(event,fn)};
    const open=dialogue(registration,undefined,Date.now,trace.final,turns);
    registerFamily(registration,query,context);
    registerWeather(registration);
    registerWeb(registration);
    api.logger.info('menu: registering reply_dispatch');
    const pendingPhotos=new Map();
    api.on('reply_dispatch',function dispatch(event,delivery,ready=false){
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
          const mid=msg.MessageSidFull||msg.MessageSid;
          const photo=inboundImage(msg);
          const key=member+'|'+scope.sessionKey.toLowerCase();
          if(!ready&&photo){
            const queue=pendingPhotos.get(key)??{};
            pendingPhotos.set(key,queue);
            const run=()=>{
              if(pendingPhotos.get(key)!==queue||delivery.abortSignal?.aborted){
                delivery.recordProcessed('completed',{reason:'photo_superseded'});
                delivery.markIdle('photo_superseded');
                return {handled:true,queuedFinal:false,counts:delivery.dispatcher.getQueuedCounts()};
              }
              return dispatch(event,delivery,true);
            };
            const task=queue.tail?queue.tail.then(run,run):Promise.resolve(run());
            queue.tail=task;
            return task.finally(()=>{
              if(queue.tail===task&&pendingPhotos.get(key)===queue)pendingPhotos.delete(key);
            });
          }
          const admission=context.admit(scope,mid);
          if(!admission){
            delivery.recordProcessed('completed',{reason:'family_duplicate'});
            delivery.markIdle('family_duplicate');
            return {handled:true,queuedFinal:false,counts:delivery.dispatcher.getQueuedCounts()};
          }
          if(!photo)pendingPhotos.delete(key);
          observe(scope,input);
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
          const result=handleTurn({root,scope,mid,input,photo,image,admission,estimate,
            receipt,begin,open,query,log,
            deliverable:!event.suppressUserDelivery&&!delivery.abortSignal?.aborted,
            imageLog:entry=>api.logger.info('family: image '+entry)});
          flow=result.flow;
          reply=result.reply;
          if(reply instanceof Promise)return reply.then(text=>text?send(text):undefined,
            ()=>{log('failed');return send(result.error);});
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
