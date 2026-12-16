// Dashboard globals are initialized by app.js before the first render.
const monitor=(()=>{
    let snapshot,metric='cpu',service='',period='1h',sort='ram',history,failed=false;
    let livePending=false,sequence=0,lastKey='',received=0;
    const names={cpu:'CPU 使用率',ram:'内存占用',temp:'CPU 温度',disk:'磁盘占用'};
    const palette={cpu:'#11986b',ram:'#5586df',temp:'#db812d',disk:'#9272ce'};
    const fixed=(v,d=1)=>Number(v).toFixed(d);
    const gib=n=>fixed(n/1024,2);
    const duration=s=>Math.floor(s/86400)+' 天 '+Math.floor(s%86400/3600)+' 小时';
    const timeLabel=(t,long=false)=>new Date((t+28800)*1000).toISOString().slice(long?5:11,16).replace('T',' ').replace('-','/');
    const unitFor=()=>({cpu:'%',ram:service?' MiB':' GiB',temp:' °C',disk:' GiB'})[metric];
    const value=v=>v==null?'—':(metric==='disk'||(metric==='ram'&&!service)?gib(v):fixed(v,metric==='cpu'?2:1))+unitFor();
    const enabled=()=>page===4&&$('#monitor');
    const tag=(cmd,v,label,selected)=>`<button data-${cmd}="${v}" aria-pressed="${selected}" class="${selected?'sel':''}">${label}</button>`;
    const sample=()=>snapshot.sample;
    function kpi(key,iconKey,num,u,desc){
        const active=!service&&metric===key;
        return `<button data-metric="${key}" class="card kpi" aria-pressed="${active}" style="--t:${palette[key]}"><div class="khead"><span class="tile">${icon(iconKey)}</span>${names[key]}</div><div class="value">${num}<em>${u}</em></div><small>${desc}</small></button>`;
    }
    function overview(){
        const s=sample();
        const minutes=Math.floor(s.uptime/60);
        const age=snapshot.age+Math.floor((Date.now()-received)/1000);
        return `<div class="row mstatus"><span class="tag ${age>45||failed?'warn':''}">${failed?'连接中断 · 上次读数':age>45?'采样延迟':'采集中'} · ${timeLabel(s.t,true)}:${String(s.t%60).padStart(2,'0')}</span><small>已运行 ${minutes<60?minutes+' 分钟':duration(s.uptime)} · 每 15 秒刷新</small></div>
          <div class="kpis">${kpi('cpu','cpu',s.cpu,'%',s.cores+' 核 · 整机平均')}
          ${kpi('ram','boxes',gib(s.ram),'GiB','可用 '+gib(s.available)+' / '+gib(s.total)+' GiB')}
          ${kpi('temp','flame',s.temp==null?'—':fixed(s.temp),'°C',s.temp==null?'传感器不可用':'处理器温度')}
          ${kpi('disk','hard-drive',gib(s.disk),'GiB','可用 '+gib(s.diskFree)+' GiB')}</div>
          <div class="mmeters">${[['内存',s.ram,s.total],['交换空间',s.swap,s.swapTotal],['根分区',s.disk,s.diskTotal]].map(([n,v,t])=>`<div><div class="row"><b>${n}</b><span>${t?fixed(v/t*100)+'%':'未启用'}</span></div><div class="mtrack"><div style="width:${t?v/t*100:0}%"></div></div><small>已用 ${gib(v)} / ${gib(t)} GiB</small></div>`).join('')}</div>`;
    }
    function serviceList(){
        const s=sample(),labels=snapshot.labels;
        const rows=Object.entries(labels).filter(([k])=>s.services[k]||k===service);
        const index=sort==='cpu'?0:1;
        rows.sort(([a],[b])=>(s.services[b]?.[index]??-1)-(s.services[a]?.[index]??-1));
        const head=`<div class="seg">${tag('sort','ram','内存 ↓',sort==='ram')}${tag('sort','cpu','CPU ↓',sort==='cpu')}</div>`;
        return card('服务占用',`<div class="mrow mhead"><span>服务 · 点击看趋势</span><span>CPU</span><span>内存 RSS</span><span>进程</span></div>`+
        rows.map(([k,label])=>{
            const r=s.services[k];
            return `<button class="mrow" data-service="${k}" aria-pressed="${service===k}"><span>${esc(label)}</span>
              <span>${r?fixed(r[0],2)+'%':'—'}</span><span>${r?fixed(r[1])+' MiB':'—'}</span><span>${r?r[2]:'—'}</span></button>`;
        }).join('')+empty('CPU 按整机算。各进程的常驻内存相加会重复计算共享页，请以顶部读数判断整机余量。'),head);
    }
    function trend(){
        const controls=`<div class="seg">${[['1h','1小时'],['24h','24小时'],['7d','7天'],['30d','30天']].map(([k,v])=>tag('period',k,v,k===period)).join('')}</div>`;
        const options=`<div class="moptions"><select aria-label="趋势对象" id="mscope"><option value="">整机</option>${Object.entries(snapshot.labels).map(([k,v])=>`<option value="${k}" ${service===k?'selected':''}>${esc(v)}</option>`).join('')}</select>
        <div class="seg">${Object.keys(names).slice(0,service?2:4).map(k=>tag('series',k,({cpu:'CPU',ram:'内存',disk:'磁盘',temp:'温度'})[k],metric===k)).join('')}</div></div>`;
        return card('历史趋势',options+'<div id="curve"></div>',controls);
    }
    function plot(){
        const box=$('#curve');
        if(!box)return;
        if(!history){box.innerHTML=empty('正在读取历史记录…');return;}
        if(history.error){box.innerHTML=empty('暂时无法读取趋势，请刷新重试。');return;}
        const {step}=history;
        const rows=history.points.filter(r=>r[4]);
        if(!rows.length){box.innerHTML=empty('所选时段没有采样记录。');return;}
        const first=rows[0][0],last=rows.at(-1)[0],wide=last-first>=86400;
        const low=Math.min(...rows.map(r=>r[3])),high=Math.max(...rows.map(r=>r[2]));
        const pad=Math.max((high-low)*.15,metric==='disk'?10:metric==='ram'?1:0.1);
        const base=Math.max(low-pad,0),top=high+pad;
        const x=t=>first===last?500:5+990*(t-first)/(last-first);
        const y=v=>170-160*(v-base)/(top-base);
        let line='',peaks='',prior;
        for(const [t,avg,max] of rows){
            const move=!prior||t-prior>step*1.7?'M':'L';
            line+=move+x(t)+','+y(avg)+'h.2';
            peaks+=move+x(t)+','+y(max)+'h.2';
            prior=t;
        }
        const path=(v,extra)=>`<path d="${v}" vector-effect="non-scaling-stroke" stroke-linecap="round" fill="none" stroke="currentColor" ${extra}/>`;
        box.innerHTML=`<div class="row stat"><small>最低 ${value(low)}</small><strong>${names[metric]}</strong><small>峰值 ${value(high)}</small></div>
        <div class="mgraph" style="color:${palette[metric]}"><svg viewBox="0 0 1000 180" preserveAspectRatio="none" role="img" aria-label="${names[metric]}趋势">${step>60?path(peaks,'opacity=".55" stroke-dasharray="4 4"'):''}${path(line,'stroke-width="2.5"')}</svg><i></i></div>
        <div class="row"><small>${timeLabel(first,wide)}</small><small>${timeLabel(last,wide)}</small></div>
        <input type="range" min="0" max="${rows.length-1}" value="${rows.length-1}" aria-label="选择历史采样点">
        <div class="mread"></div>
        <small>${step===60?'每分钟采样':step/60+' 分钟分组 · 实线为均值，虚线为采样峰值'} · ${rows.reduce((n,r)=>n+r[4],0)} 个样本，仅显示有记录的时段</small>`;
        const slider=box.querySelector('input'),graph=box.querySelector('.mgraph');
        const read=i=>{
            const [t,v,peak]=rows[i];
            slider.value=i;
            graph.querySelector('i').style.left=x(t)/10+'%';
            box.querySelector('.mread').textContent=timeLabel(t,true)+'　'+value(v)+(step>60?'　峰值 '+value(peak):'');
        };
        graph.onpointermove=graph.onclick=e=>{
            const rect=graph.getBoundingClientRect();
            const wanted=first+(last-first)*(e.clientX-rect.left)/rect.width;
            read(rows.reduce((best,r,i)=>Math.abs(r[0]-wanted)<Math.abs(rows[best][0]-wanted)?i:best,0));
        };
        slider.oninput=()=>read(+slider.value);
        read(rows.length-1);
    }
    async function query(path){
        const res=await fetch('/api/'+path,{headers:{'X-Home-AI':'dashboard'},signal:AbortSignal.timeout(9000)});
        if(res.status===401)location.reload();
        if(!res.ok)throw Error('metrics offline');
        return res.json();
    }
    async function loadChart(force=false){
        const key=`history?window=${period}&metric=${metric}&service=${encodeURIComponent(service)}`;
        if(lastKey!==key){history=null;lastKey=key;}
        if(history&&!force&&!history.error)return;
        const ticket=++sequence;
        try{
            const response=await query(key);
            if(ticket===sequence)history=response;
        }catch{if(ticket===sequence)history={error:true};}
        if(enabled())plot();
    }
    function paint(){
        if(!enabled()||!snapshot)return;
        $('#mnow').innerHTML=overview();
        $('#mlist').innerHTML=serviceList();
        if(!$('#curve')){
            $('#mtrend').innerHTML=trend();
            plot();
        }
    }
    async function update(force=false){
        if(!enabled()||livePending)return;
        livePending=true;
        try{
            const fresh=await query('metrics');
            const changed=Math.floor(fresh.sample.t/60)!==Math.floor((snapshot?.sample.t||0)/60);
            snapshot=fresh;received=Date.now();failed=false;
            if(enabled()){
                paint();
                loadChart(changed||force);
            }
        }catch{
            failed=true;
            if(enabled()){
                if(snapshot)paint();
                else $('#mnow').innerHTML=empty('暂时没有采样，15 秒后重试。');
            }
        }finally{livePending=false;}
    }
    function choose(k){
        service=k;
        if(service&&!['cpu','ram'].includes(metric))metric='ram';
    }
    function change(){
        $('#mtrend').innerHTML=trend();
        loadChart();
        paint();plot();
    }
    document.addEventListener('change',e=>{
        if(e.target.id==='mscope'){choose(e.target.value);change();}
    });
    function click(b){
        const a=b.dataset;
        if(b.id==='refresh'){update(true);return true;}
        if(a.sort){sort=a.sort;paint();return true;}
        if(a.metric){metric=a.metric;service='';}
        else if(a.series)metric=a.series;
        else if(a.period)period=a.period;
        else if(a.service){metric=sort;choose(a.service);}
        else return false;
        change();
        if(a.service)$('#mtrend').scrollIntoView({behavior:'smooth',block:'start'});
        return true;
    }
    function view(){
        queueMicrotask(()=>{paint();update(true);});
        return '<div id="monitor"><div id="mnow">正在读取树莓派状态…</div><div id="mtrend"></div><div id="mlist"></div></div>';
    }
    setInterval(()=>{if(!document.hidden)update();},15000);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)update(true);});
    return {click,view};
})();
