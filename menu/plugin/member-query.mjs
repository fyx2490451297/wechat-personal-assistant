import {verified} from './lookup.mjs';

const kinds=new Set(['household_lookup','household_weather','household_search','household_read']);
const fail='这次没能核实查询结果，请稍后再试。';

function validate(name,args,schema,input){
  if(!args||Array.isArray(args)||typeof args!=='object')return false;
  if(!Object.keys(args).every(k=>Object.hasOwn(schema.properties,k)))return false;
  if(schema.required&&!schema.required.every(k=>Object.hasOwn(args,k)))return false;
  if(name==='household_lookup')return Array.isArray(args.topics)&&args.topics.length>=1&&args.topics.length<=5&&
    args.topics.every(x=>schema.properties.topics.items.enum.includes(x));
  if(!Object.entries(args).every(([k,x])=>typeof x==='string'&&x.length>0&&x.length<=(schema.properties[k].maxLength||32)&&
     (!schema.properties[k].enum||schema.properties[k].enum.includes(x))))return false;
  if(name==='household_search')return /搜索|搜一下|查一下|联网/.test(input)&&input.includes(args.query);
  if(name==='household_read')return /阅读|打开|读一下|链接|网页|第[一二三123]/.test(input);
  return !args.city||input.includes(args.city);
}

function format(name,data){
  if(name==='household_weather')return data;
  if(name==='household_lookup'){
    const rows=JSON.parse(data);
    return rows.map(({topic,data,error,truncated})=>{
      if(!data)return topic+' · '+(error||'暂无记录');
      if(topic==='当前上下文'){
        const view=JSON.parse(data);
        const pending=Object.entries(view.待核对草稿数).map(([kind,count])=>kind+count+'份');
        return ['上海时间 '+view.上海时间,'最近查询：'+(view.最近查询主题.join('、')||'暂无'),
          '近期订单：'+view.近期订单张数+' 张','待核对草稿：'+(pending.join('、')||'暂无')].join('\n');
      }
      if(topic==='近期订单'&&data.startsWith('{')){
        const records=JSON.parse(data).订单;
        return '近期订单（仅识别结果，可能重复）\n'+records.map((items,i)=>
          '第'+(i+1)+'张 · '+items.map(x=>x.name+(x.approx?'约':'')+x.amount+x.unit).join('、')).join('\n');
      }
      return topic+'\n'+data+(truncated?'\n仅显示部分内容。':'');
    }).join('\n\n');
  }
  if(!data.includes('{'))return data;
  const page=JSON.parse(data.slice(data.indexOf('{')));
  return page.results||'网页摘录（请核对原文）\n'+page.excerpt+'\n来源：'+page.source;
}

// Keep results local. Only the originating private chat receives the rendered text.
export function memberQuery(api,factories,verify=verified){
  return async function query(event,ctx,t,active){
    const reply=text=>({payload:{text}});
    const sessionKey=event.sessionKey||ctx.sessionKey;
    const current=()=>active()&&t.flow.current()&&t.until>Date.now();
    const scope={sessionKey,agentId:t?.agent,accountId:ctx.accountId,runId:event.runId};
    if(!t||t.agent!=='family-01'||ctx.channelId!=='openclaw-weixin'||t.used||
       !current()||!verify(scope)||!t.input||!sessionKey||
       ctx.sessionKey&&sessionKey.toLowerCase()!==ctx.sessionKey.toLowerCase())return reply(fail);
    const policy=api.config?.agents?.entries?.[t.agent]?.tools;
    try{
      const raw=event.payload.text.trim().slice('【家庭查询】'.length);
      if(raw.length>1800)return reply(fail);
      const plan=JSON.parse(raw);
      if(Object.keys(plan).length!==2||!kinds.has(plan.name)||!policy?.allow?.includes(plan.name)||
         policy.deny?.includes(plan.name))return reply(fail);
      const tool=factories.get(plan.name)?.(scope);
      if(!tool||!validate(plan.name,plan.args,tool.parameters,t.input))return reply(fail);
      t.used=true;
      const response=await tool.execute('member-query',plan.args);
      if(!current()||!verify(scope))return {cancel:true};
      const data=response?.content?.[0]?.text;
      if(!data||response.isError)return reply(fail);
      const text=format(plan.name,data);
      return reply(text.length>1800?text.slice(0,1770)+'\n内容较长，请分项查询。':text);
    }catch{return reply(fail);}
  };
}
