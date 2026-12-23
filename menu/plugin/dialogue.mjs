import {batch} from './actions.mjs';
import {verified} from './lookup.mjs';
import {protect} from './chat-web.mjs';

const actions=['入库','消耗','报损','盘点'];
const slots=['早餐','午餐','晚餐'];
const text={type:'string'};
const properties={
  kind:{type:'string',enum:['库存','菜单','做饭','记餐','继续']},
  target:{type:'string',enum:['库存','菜单','菜谱','记餐'],description:'仅继续时按需指定原草稿类别'},
  items:{type:'array',minItems:1,maxItems:6,items:{type:'object',additionalProperties:false,
    required:['action','name','amount','unit'],properties:{
      action:{type:'string',enum:actions},name:text,amount:{type:'number'},
      unit:{type:'string',enum:['公斤','千克','斤','克','毫升','升','枚','个']}}}},
  date:{type:'string',description:'上海日期 YYYY-MM-DD'},
  slot:{type:'string',enum:[...slots,'加餐']},
  dish:{type:'string',description:'菜单菜名、已做的家庭菜谱名，或本人吃的食物及份量'},
  people:{type:'integer',minimum:1,maximum:20}
};
const parameters={type:'object',properties,required:['kind'],additionalProperties:false};
const result=text=>({content:[{type:'text',text}],details:{}});
const exact=(obj,fields)=>obj&&typeof obj==='object'&&Object.keys(obj).length===fields.length&&
  fields.every(k=>Object.hasOwn(obj,k));
const safe=s=>typeof s==='string'&&/^[\p{Script=Han}a-zA-Z0-9 .、，,＋+()（）]{1,70}$/u.test(s)&&
  /\p{Script=Han}/u.test(s)&&!/(确认|撤销|取消|删除|草稿|按菜单|照菜单|和菜单一样|拍照|只吃了|改为|份量改)/.test(s);

// Build only preview commands. Neither a destination nor a confirmation code is an argument.
export function proposal(a,now=Date.now()){
  if(a?.kind==='库存'&&exact(a,['kind','items'])&&Array.isArray(a.items)&&
    a.items.every(x=>exact(x,['action','name','amount','unit'])))return batch(a.items);
  if(a?.kind==='做饭'&&exact(a,['kind','dish','people'])&&safe(a.dish)&&
    /^[\p{Script=Han}]{1,24}$/u.test(a.dish)&&Number.isInteger(a.people)&&a.people>=1&&a.people<=20)
    return '做饭 '+a.dish+' '+a.people+'人';
  if(exact(a,['kind','date','slot','dish'])&&safe(a.dish)&&typeof a.date==='string'&&
     /^\d{4}-\d\d-\d\d$/.test(a.date)&&Number.isFinite(Date.parse(a.date))&&
     new Date(a.date).toISOString().slice(0,10)===a.date){
    if(a.kind==='菜单'&&slots.includes(a.slot))return '改菜单:'+a.date+':'+a.slot+':'+a.dish;
    if(a.kind==='记餐'&&[...slots,'加餐'].includes(a.slot)){
      const delta=Math.floor((now+28800000)/86400000)-Date.parse(a.date)/86400000;
      if(delta>=0&&delta<=2)return '记'+['今天','昨天','前天'][delta]+a.slot+a.dish;
    }
  }
  throw Error('invalid proposal');
}

const key=ctx=>ctx.sessionKey?.toLowerCase();
export function dialogue(api,authorize=verified,clock=Date.now,onFinal=()=>{},turns=new Map()){
  function open(ctx,flow,input){
    const k=key(ctx);
    for(const [id,t] of turns)if(t.until<=clock())turns.delete(id);
    turns.delete(k);
    if(!flow)return;
    const turn={flow,input:ctx.agentId==='family-01'?input:undefined,agent:ctx.agentId,until:clock()+180000};
    turns.set(k,turn);
    setTimeout(()=>{if(turns.get(k)===turn)turns.delete(k);},180000).unref?.();
  }
  const factory=ctx=>{
    const k=key(ctx),bound=turns.get(k);
    return {name:'household_draft',label:'家庭操作草稿',parameters,
      description:'用户想回到刚才的操作、重看待确认内容时传 kind=继续，可选 target 指定类别。仅重显已有草稿，不重新生成。仅在本人明确要求变更或陈述实际变动时生成一次新预览。库存传 items，菜单/记餐传 date、slot、dish，做饭按菜谱扣库存传 dish、people。仅传对应字段。不要猜数量。咨询、建议和假设不调用。不能确认或执行。',
      async execute(_id,args,signal){
        if(!authorize(ctx)||ctx.backgroundRun||ctx.memoryFlush||
           ctx.agentAccountId&&ctx.agentAccountId!==k?.split(':')[3]||ctx.inputProvenance?.kind==='internal_system'||
           ctx.requesterSenderId&&ctx.requesterSenderId.toLowerCase()!==k?.split(':').slice(5).join(':'))
          return result('仅限本人的微信私聊。');
        const t=turns.get(k);
        const valid=()=>t&&t===turns.get(k)&&(!bound||bound===t)&&t.agent===ctx.agentId&&
          t.until>clock()&&!signal?.aborted&&t.flow.current();
        if(!valid()||t.used)return result('本轮不可再生成草稿，请用户核对或重新说明。');
        const resume=args?.kind==='继续';
        let command;
        try{
          if(resume){
            if(!exact(args,['kind'])&&!(exact(args,['kind','target'])&&properties.target.enum.includes(args.target)))
              throw Error('invalid target');
          }else command=proposal(args,clock());
        }
        catch{return result('没有生成草稿。请核对所需字段、食材名称、数量、单位或日期。');}
        protect(ctx);
        ctx.assertInvocationCurrent?.();
        t.used=true;
        try{
          const preview=resume?t.flow.resume(args.target):await t.flow.stage(command,args.kind);
          if(!valid())return result('消息已更新，不要确认旧结果。');
          if(!preview?.text)return result('未生成草稿，请核对信息。');
          if(preview.arm){
            t.preview=preview;
            t.run=ctx.runId;
          }
          api.logger.info('family: agent preview '+args.kind+' ready='+!!preview.arm);
          return result(preview.text);
        }catch{return result('无法核实草稿，请勿声称操作成功。');}
      }};
  };
  api.registerTool?.(factory,{name:'household_draft',optional:true});

  // Some isolated workspaces have no plugin tool projection. Only accept a complete
  // structured preview on the verified active turn, under the same explicit grant.
  async function renderPlan(event,ctx,k,t){
    const reply=text=>({payload:{...event.payload,text}});
    const failed='没有生成草稿。请说明食材和数量，或使用明确指令。';
    const policy=api.config?.agents?.entries?.[t?.agent]?.tools;
    if(!t||t.agent!=='family-01'||ctx.channelId!=='openclaw-weixin'||key(ctx)&&key(ctx)!==k||
      !policy?.allow?.includes('household_draft')||policy.deny?.includes('household_draft')||
      t.used||!t.flow.current()||t.until<=clock())return reply(failed);
    try{
      const raw=event.payload.text.trim().slice('【家庭草稿】'.length);
      if(raw.length>1500)return reply(failed);
      const tool=(api.factories?.get("household_draft")||factory)({sessionKey:k,agentId:t.agent,accountId:ctx.accountId,runId:event.runId});
      const response=await tool.execute('preview',JSON.parse(raw));
      if(turns.get(k)!==t||!t.flow.current())return {cancel:true};
      const p=t.preview;
      t.preview=null;
      return reply(p?p.arm():response.content[0].text);
    }catch{return reply(failed);}
  }

  // The model may summarize advice. Use the service's exact values for confirmations.
  api.on('reply_payload_sending',(event,ctx)=>{
    onFinal(event,ctx);
    if(event.kind!=='final'||!event.payload?.text)return;
    const k=key(event)||key(ctx),t=turns.get(k),p=t?.preview;
    if(event.payload.text.trim().startsWith('【家庭查询】')&&api.memberQuery)
      return api.memberQuery(event,ctx,t,()=>turns.get(k)===t);
    if(event.payload.text.trim().startsWith('【家庭草稿】'))return renderPlan(event,ctx,k,t);
    const replay=/^【重显(?:库存|菜单|记餐|菜谱)草稿】$/.test(event.payload.text.trim());
    if(ctx.channelId!=='openclaw-weixin')return;
    if(!p||!t.flow.current()||t.until<=clock()||t.run&&event.runId&&t.run!==event.runId){
      if(replay)return {payload:{...event.payload,text:'本轮无法重显，请重新查看原消息。'}};
      return;
    }
    if(!(t.run&&event.runId===t.run)&&!event.payload.text.includes(p.marker))return;
    t.preview=null;
    if(p.resume)return {payload:{...event.payload,text:p.arm()}};
    const advice=event.payload.text.split('【操作预览】');
    const prefix=advice.length===2&&advice[1].includes(p.marker)?advice[0].trim():'';
    return {payload:{...event.payload,text:(prefix?prefix+'\n\n':'')+p.arm()}};
  });
  return open;
}
