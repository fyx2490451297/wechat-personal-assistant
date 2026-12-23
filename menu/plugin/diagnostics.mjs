import {randomBytes} from 'node:crypto';

const tools=new Set(['household_lookup','household_weather','household_draft','household_search','household_read']);
const routes=new Set(['text','photo','stock','recipe','meal','menu','web','agent','local','guard']);
const events=new Set(['inbound','routed','tool_start','tool_ok','tool_error','tool_denied','queued','suppressed','agent_final','failed','model_ok','model_error','available','runtime_result','runtime_error']);
const intents=new Set(['库存','菜单','做饭','记餐']);
const id=ctx=>ctx.sessionKey?.toLowerCase();

// All logged values are generated locally or allowlisted. Never log input, tool arguments or errors.
export function diagnostics(api,clock=Date.now,turns=new Map()){
  const factories=new Map();
  const emit=(t,event,label,ms)=>{
    if(!events.has(event))return;
    const entry={trace:t.trace,role:t.role,event,elapsedMs:Math.max(0,clock()-t.start)};
    if(tools.has(label)||routes.has(label)||intents.has(label))entry.label=label;
    if(Number.isFinite(ms))entry.durationMs=Math.max(0,ms);
    api.logger.info('family.trace '+JSON.stringify(entry));
  };
  // Observe host-level failures as well as tool execution. Never inspect or alter result content.
  api.registerAgentToolResultMiddleware?.((event,ctx)=>{
    const t=turns.get(id(ctx));
    if(!t||!tools.has(event.toolName)||clock()-t.start>180000)return;
    emit(t,event.isError?'runtime_error':'runtime_result',event.toolName);
  },{matcher:[...tools]});
  function start(ctx,photo){
    const k=id(ctx),start=clock();
    for(const [key,t] of turns)if(start-t.start>180000)turns.delete(key);
    const t={start,role:ctx.agentId==='main'?'owner':'member',trace:randomBytes(6).toString('hex')};
    turns.set(k,t);
    if(turns.size>32)turns.delete(turns.keys().next().value);
    emit(t,'inbound',photo?'photo':'text');
    return (event,label,ms)=>emit(t,event,label,ms);
  }
  function registerTool(factory,options){
    if(!tools.has(options.name))throw Error('Unknown tool');
    const build=ctx=>{
      const instance=factory(ctx);
      if(!instance)return instance;
      const name=options.name,k=id(ctx);
      const t=turns.get(k);
      if(t)emit(t,'available',name);
      return {...instance,async execute(...args){
        const current=turns.get(k),before=clock();
        if(current)emit(current,'tool_start',name);
        try{
          const response=await instance.execute(...args);
          if(current){
            const value=response?.content?.[0]?.text;
            if(name==='household_draft'&&intents.has(args[1]?.kind))emit(current,'routed',args[1].kind);
            const rejected=/仅限|未联网|不可再生成|已限制/.test(value);
            const failed=response?.isError||/暂不可用|暂时无法|失败|没有生成草稿|无法核实|未能/.test(value);
            emit(current,rejected?'tool_denied':failed?'tool_error':'tool_ok',name,clock()-before);
          }
          return response;
        }catch(e){
          if(current)emit(current,'tool_error',name,clock()-before);
          throw e;
        }
      }};
    };
    factories.set(options.name,build);
    api.registerTool?.(build,{...options,workspaceAccess:false});
  }
  function final(event,ctx){
    const t=turns.get(id(event)||id(ctx));
    if(t&&event.kind==='final'&&ctx.channelId==='openclaw-weixin')emit(t,'agent_final','agent');
  }
  return {start,registerTool,final,factories};
}
