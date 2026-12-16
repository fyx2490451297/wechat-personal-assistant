const $ = selector => document.querySelector(selector);
const icon = key => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[key].map(([tag,a])=>`<${tag} ${Object.entries(a).map(([k,v])=>`${k}="${v}"`).join(' ')}/>`).join('')}</svg>`;
const esc = value => String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const pic = c => `<img alt="" src="${c.codePointAt(0)}.webp">`;
const art = name => pic([['虾','🍤'],['鱼','🐟'],['蛋','🥚'],['米','🍚'],['面','🍜'],['鸡','🍗'],['奶','🥛'],['茄','🍅'],['菇','🍄'],['玉米','🌽'],['菜','🥦']].find(([s])=>name.includes(s))?.[1]||'🥗');
const nav = ['家庭概览','家庭菜单','食材库存','家庭菜谱','系统监控','周五计划'];
const keys = ['layout-dashboard','calendar-days','boxes','utensils','cpu','shopping-cart'];
const unit = u => ({g:'克',ml:'毫升',piece:'个',egg:'枚'})[u];
const slots = ['早餐','午餐','晚餐','外购拿铁'];
const stamp = day => day.slice(5).replace('-','/');
const weekday = day => '周'+'日一二三四五六'[new Date(day).getUTCDay()];
const empty = msg => `<p class="space muted">${msg}</p>`;
const card = (name,body,action='') => `<section class="card"><div class="row"><h2>${name}</h2>${action}</div>${body}</section>`;
const link = (name,index) => `<button class="link" data-page="${index}">${name} →</button>`;
const status = x => x.quantity==null?'待盘点':x.quantity===0?'已用完':x.quantity<x.reorder_level?'低于补货线':'有库存';
const needs = x => status(x)!=='有库存';
let data,days,day,page=location.hash==='#monitor'?4:0,filter=0,search='',busy=false;
function kpis(){
    const stock=data.stock,recipes=data.recipes;
    return '<div class="kpis">'+[
        ['菜单安排',keys[1],days.length,'天',days.length?stamp(days[0])+' – '+stamp(days.at(-1)):'暂无计划',1,'#10996d'],
        ['食材库存','boxes',stock.length,'种',stock.filter(x=>x.quantity>0).length+' 种有余量',2,'#489ed9'],
        ['待盘点','archive',stock.filter(x=>x.quantity==null).length,'种','查看未登记余量',2,'#d98534'],
        ['家庭菜谱','utensils',recipes.length,'道',recipes.filter(x=>x.family_owned).length+' 道家庭版本',3,'#8674dc']
    ].map(([name,k,n,u,hint,target,color],i)=>`<button class="card kpi" data-page="${target}" data-filter="${i===2?1:0}"><div class="khead"><span class="tile" style="--t:${color}">${icon(k)}</span>${name}</div><div class="value">${n}<em>${u}</em></div><small>${hint}</small></button>`).join('')+'</div>';
}
function meals(){
    if(!day)return empty('暂无已同步菜单');
    const list=data.menu.filter(x=>x.day===day);
    return `<div class="dates">${days.map(d=>`<button data-day="${d}" aria-pressed="${d===day}"><small>${weekday(d)}</small><b>${stamp(d)}</b></button>`).join('')}</div>`+
      slots.map((slot,i)=>{
          const titles=list.filter(x=>x.slot===slot).map(x=>esc(x.title));
          return titles.length?`<div class="item">${pic(['🍳','🍱','🥗','☕'][i])}<div class="grow"><small>${slot}</small><br><strong>${titles.join(' · ')}</strong></div></div>`:'';
      }).join('');
}
function ring(){
    const n=data.stock.length,known=data.stock.filter(x=>x.quantity!=null).length;
    return `<div class="ring" style="--fill:conic-gradient(var(--line) ${100*known/(n||1)}%,var(--track) 0)"><div><strong>${known} / ${n}</strong><small>已登记余量</small></div></div>`+
    ['有库存','已用完','待盘点','低于补货线'].map((s,i)=>`<div class="row stat"><span><i class="dot" style="--t:${['#11a673','#eb9454','#9483d7','#dc5468'][i]}"></i> ${s}</span><b>${data.stock.filter(x=>status(x)===s).length} 种</b></div>`).join('');
}
function stockRows(rows){
    return rows.map(x=>`<div class="item">${art(x.name)}<div class="grow"><strong>${esc(x.name)}</strong><br><small>${x.counted_on?'盘点于 '+x.counted_on:'无盘点日期'}${x.reorder_level==null?'':' · 补货线 '+x.reorder_level+unit(x.unit)}</small></div><b>${x.quantity==null?'—':x.quantity+unit(x.unit)}</b><span class="tag ${needs(x)?'warn':''}">${status(x)}</span></div>`).join('')||empty('没有符合条件的食材');
}
function recipeRows(rows){
    return rows.map(r=>`<details><summary class="item">${art(r.name)}<div class="grow"><strong>${esc(r.name)}</strong><br><small>${r.family_owned?'家庭版 v'+r.version:'Notion'} · ${r.servings?r.servings+' 人份':'份数待补'} · ${r.steps.length} 步</small></div><span class="more">＋</span></summary>
    <div class="detail">${r.items.map(([label,q,u,origin])=>`<div class="row stat"><span>${esc(label)}　${q}${unit(u)}</span><small>${esc(origin||'来源未标注')}</small></div>`).join('')||empty('原稿未登记食材用量')}
    <ol>${r.steps.map(step=>`<li>${esc(step)}</li>`).join('')}</ol></div></details>`).join('')||empty('没有符合条件的菜谱');
}
function overview(){
    const attention=data.stock.filter(needs);
    return kpis()+`<div class="grid">${card('菜单预览',meals(),link('全部菜单',1))}${card('库存概况',ring(),link('全部食材',2))}</div>
      <div class="grid">${card('需要留意',attention.length?stockRows(attention.slice(0,4)):empty('没有待盘点或缺货的食材'),link('查看库存',2))}${card('菜谱速览',recipeRows(data.recipes.slice(0,3)),link('全部菜谱',3))}</div><div class="row notice"><span>树莓派 · 设备与服务</span>${link('系统监控',4)}</div>`;
}
function matches(){
    const term=search.trim().toLowerCase();
    if(page===2)return stockRows(data.stock.filter(x=>x.name.toLowerCase().includes(term)&&
      (!filter||(filter===1?x.quantity==null:needs(x)&&x.quantity!=null))));
    return recipeRows(data.recipes.filter(r=>[r.name,...r.items.map(x=>x[0])].join(' ').toLowerCase().includes(term)&&
      (!filter||(filter===1?r.family_owned:!r.family_owned))));
}
function browse(){
    const stock=page===2;
    const labels=stock?['全部','待盘点','用完或偏低']:['全部','家庭版','Notion'];
    return card(nav[page],`<input type="search" aria-label="搜索" placeholder="${stock?'搜索食材':'搜索菜名或食材'}" value="${esc(search)}"><div id="results">${matches()}</div>`,
      `<div class="seg">${labels.map((s,i)=>`<button data-tab="${i}" class="${i===filter?'sel':''}">${s}</button>`).join('')}</div>`);
}
let weeks=[],weekIndex=0;
function weekView(){
    if(!weeks)return card('家庭周计划',empty('暂时读不到周计划，请刷新重试。'));
    const plan=weeks[weekIndex];
    if(!plan)return card('家庭周计划',empty('每周五 12:00 生成下周草稿。当前暂无记录。'));
    const pick='<select id="pickweek" aria-label="选择周计划">'+weeks.map((w,i)=>
        '<option value="'+i+'" '+(i===weekIndex?'selected':'')+'>'+esc(w.start)+' 至 '+esc(w.end)+'</option>').join('')+'</select>';
    const header='<div class="notice row"><b>'+esc(plan.mode)+' · '+(plan.preview?'提前预览':'周五草稿')+
        '</b><span>'+esc(plan.created.slice(0,16).replace('T',' '))+'</span></div>';
    const lines=rows=>rows.map(text=>'<div class="item">'+esc(text)+'</div>').join('');
    return header+'<div class="space">'+card('每周菜单',lines(plan.menu),pick)+'</div><div class="space">'+
        card('采购建议',lines(plan.shopping),'<span class="tag">未下单</span>')+'</div>';
}
document.addEventListener('change',e=>{
    if(e.target.id==='pickweek'){weekIndex=Number(e.target.value);render();}
});
function render(){
    const today=page===4?new Date(Date.now()+28800000).toISOString().slice(0,10):data.now.slice(0,10);
    $('aside').innerHTML=`<div class="brand"><div class="logo">${icon('house')}</div>Home AI</div>
    <nav><small>我的家庭</small>${nav.map((n,i)=>`<button class="${i===page?'active':''}" data-page="${i}">${icon(keys[i])}${n}</button>`).join('')}</nav>${location.protocol==="https:"?'<form action="/logout" method="post"><button class="btn">退出登录</button></form>':""}
    <footer><div class="flex"><div class="avatar">${icon('server')}</div><div><b>家庭数据中心</b><small>树莓派 · 只读</small></div></div></footer>`;
    $('main').innerHTML=`<header class="row"><div class="flex"><button class="mobile icon" aria-label="菜单" id="open">${icon('menu')}</button><div><div class="flex"><h1>${nav[page]}</h1><span class="tag">共享只读</span></div><p>${today}　${weekday(today)}</p></div></div>
    <div class="tools"><button class="icon" id="theme" aria-label="切换主题">${icon(document.body.classList.contains('dark')?'sun':'moon')}</button>
    <button class="btn primary" id="refresh" aria-label="刷新">${icon('refresh-cw')}<span>刷新</span></button></div></header>`+
    [overview,()=>card('按日期查看',meals(),'<small>Notion 排餐计划</small>'),browse,browse,monitor.view,weekView][page]()+
    (page===4?'':page===5?empty('周五 12:00 生成 · 计划按生成时的库存试算，购买前请重新核对。'):`<p class="space muted">菜单与库存同步　${esc(data.sync)}　·　约每 15 分钟同步一次<br>菜谱读取于 ${data.now.slice(11,16)}　·　请在微信中确认修改</p>`);
}
async function refresh(){
    if(busy)return;
    busy=true;
    $('main').setAttribute('aria-busy','true');
    try{
        const res=await fetch('/api/home',{headers:{'X-Home-AI':'dashboard'},signal:AbortSignal.timeout(9000)});
        if(res.status===401)return location.reload();
        if(!res.ok)throw Error();
        data=await res.json();
        try{
            const list=await fetch('/api/weeks',{headers:{'X-Home-AI':'dashboard'},signal:AbortSignal.timeout(5000)});
            if(!list.ok)throw Error();
            weeks=await list.json();weekIndex=0;
        }catch{weeks=null;}
        days=[...new Set(data.menu.map(m=>m.day))];
        if(!days.includes(day))day=days.find(d=>d>=data.now.slice(0,10))||days.at(-1);
        render();
    }catch{
        $('main').innerHTML=card('暂时无法连接家庭数据中心','<p class="space">请检查网络和树莓派服务。</p><button class="btn space" data-page="4">系统监控</button> <button class="btn primary space" id="refresh">重新连接</button>');
    }finally{busy=false;$('main').removeAttribute('aria-busy');}
}
document.addEventListener('click',event=>{
    const b=event.target.closest('button,#shade');
    if(!b||b.form)return;
    if(page===4&&monitor.click(b))return;
    if(b.id==='refresh')return refresh();
    if(b.id==='open'||b.id==='shade')return document.body.classList.toggle('open');
    if(b.id==='theme'){
        document.body.classList.toggle('dark');
        localStorage.setItem('home-theme',document.body.classList.contains('dark')?'dark':'light');
        b.innerHTML=icon(document.body.classList.contains('dark')?'sun':'moon');
        return;
    }
    if(b.dataset.page!=null){
        page=+b.dataset.page;
        window.history.replaceState(null,'',page===4?'#monitor':location.pathname);
        filter=+(b.dataset.filter||0);
        search='';
        document.body.classList.remove('open');
        window.scrollTo(0,0);
        if(page!==4&&!data)return refresh();
    }
    if(b.dataset.day)day=b.dataset.day;
    if(b.dataset.tab)filter=+b.dataset.tab;
    render();
});
document.addEventListener('input',event=>{
    if(event.target.type==='search'){
        search=event.target.value;
        $('#results').innerHTML=matches();
    }
});
document.body.classList.toggle('dark',localStorage.getItem('home-theme')==='dark');
if(page===4)render();else refresh();
