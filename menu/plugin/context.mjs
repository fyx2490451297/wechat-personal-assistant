// The gateway verifies the owner before admission. Tool reads verify it again.
const minute=60000;
const key=ctx=>ctx.sessionKey.toLowerCase();
const id=ctx=>ctx.agentId??ctx.member;
const types=['库存','菜单','菜谱','记餐'];
const displayTime=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'});

export function createContext(clock=Date.now){
  const sessions=new Map(),turns=new Map(),traces=new Map(),receipts=new Map();
  function expire(k){
    clearTimeout(sessions.get(k)?.timer);
    for(const map of [sessions,turns,traces,receipts])map.delete(k);
  }
  function read(ctx){
    const k=key(ctx),s=sessions.get(k);
    if(!s||!id(ctx)||s.owner!==id(ctx))return;
    if(s.expires<=clock()){expire(k);return;}
    return s;
  }
  function admit(ctx,mid){
    const now=clock(),k=key(ctx);
    if(!k||!id(ctx))throw Error('missing session');
    for(const [other,s] of sessions)if(s.expires<=now)expire(other);
    const state=sessions.get(k)??{owner:id(ctx),seen:new Set(),drafts:[],orders:[]};
    if(state.owner!==id(ctx))throw Error('wrong session');
    if(mid&&state.seen.has(String(mid)))return;
    if(mid){
      state.seen.add(String(mid));
      if(state.seen.size>128)state.seen.delete(state.seen.values().next().value);
    }
    const turn=Symbol();
    state.turn=turn;
    state.expires=now+30*minute;
    state.drafts=state.drafts.filter(x=>x.until>now);
    state.orders=state.orders.filter(x=>x.until>now);
    sessions.set(k,state);
    turns.delete(k);
    const current=()=>sessions.get(k)?.turn===turn&&clock()<state.expires;
    clearTimeout(state.timer);
    state.timer=setTimeout(()=>{if(sessions.get(k)?.turn===turn)expire(k);},30*minute);
    state.timer.unref?.();
    const last=state.active,previous=state.picture,supplement=state.supplement;
    state.active=state.picture=state.supplement=null;
    function order(items){
      if(!current()||!items.length)return;
      const rows=items.slice(0,16).map(({name,amount,unit,approx})=>({name,amount,unit,approx}));
      state.orders=[...state.orders.slice(-2),{rows,until:clock()+30*minute}];
    }
    return {now,current,state,previous,last,supplement,order};
  }
  function recent(ctx){
    const rows=(read(ctx)?.orders??[]).filter(x=>x.until>clock()).map(x=>x.rows);
    return rows.length?JSON.stringify({说明:'近30分钟内最多三张订单，按发送顺序，仅识别结果，未核实入库，可能重叠',订单:rows}):'没有近期订单识别记录';
  }
  // Project only bounded task metadata. No confirmation tokens, raw messages or attachments.
  function overview(ctx){
    const s=read(ctx),now=clock();
    const pending=(s?.drafts??[]).filter(d=>d.until>now);
    const counts=Object.fromEntries(types.map(t=>[t,pending.filter(d=>d.type===t).length]).filter(([,n])=>n));
    const orders=(s?.orders??[]).filter(o=>o.until>now);
    const history=(s?.queries??[]).filter(q=>q.until>now).map(q=>q.topics);
    return JSON.stringify({
      上海时间:displayTime.format(now),
      最近查询主题:history.at(-1)??[],
      最近查询顺序:history,
      可重显草稿类别:types.filter(type=>pending.filter(d=>d.type===type).length===1&&pending.some(d=>d.type===type&&d.preview)),
      近期订单张数:orders.length,
      待核对草稿数:counts,
      等待补图:!!(s?.album?.until>now||s?.supplement>now||receipts.get(key(ctx))>now)&&!!s,
      说明:'仅供衔接话题。识别结果不代表实存，草稿不代表已执行。没有明确授权不要修改。'
    });
  }
  function capture(ctx){
    const s=read(ctx),turn=s?.turn;
    return topics=>{
      if(s&&s===read(ctx)&&s.turn===turn&&topics.length)
        s.queries=[...(s.queries??[]).slice(-2),{topics:[...new Set(topics)].slice(0,5),until:clock()+10*minute}];
    };
  }
  return {admit,recent,overview,capture,turns,traces,receipts};
}
