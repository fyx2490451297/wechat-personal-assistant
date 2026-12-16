const $ = (q) => document.querySelector(q),
    icon = (k) =>
        `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[
            k
        ]
            .map(
                ([tag, a]) =>
                    `<${tag} ${Object.entries(a)
                        .map(([k, v]) => `${k}="${v}"`)
                        .join(" ")}/>`,
            )
            .join("")}</svg>`,
    img = (c) => `<img alt="" src="${c.codePointAt(0)}.webp">`;
const nav = [
        "家庭概览",
        "每日饮食",
        "食材库存",
        "采购清单",
        "餐饮收支",
        "营养与健康",
        "AI 助手",
        "数据备份",
        "系统监控",
    ],
    keys = [
        "layout-dashboard",
        "utensils",
        "boxes",
        "shopping-cart",
        "wallet",
        "heart-pulse",
        "bot",
        "database-backup",
        "cpu",
    ];
const labels = ["食材采购", "外出就餐", "家政人工", "配送及其他"],
    colors = ["#10996d", "#f4af60", "#9282df", "#65b8de"],
    sum = (a) => a.reduce((x, y) => x + y, 0),
    fmt = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 }),
    money = (n) =>
        "¥" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    txt = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
let page = 0,
    period = 0,
    filter = 0,
    tm;
const init = () => ({
    budget: 1800,
    dark: false,
    online: false,
    queue: 0,
    logs: ["12/13  21:00", "12/06  21:00", "11/29  21:00"],
    meals: [
        ["早餐", "水煮蛋 + 坚果 + 蓝莓 + 美式咖啡", 245, "🍳"],
        ["午餐", "照烧鸡腿 + 西兰花 + 杂粮饭", 515, "🍱"],
        ["加餐", "原味拿铁", 145, "☕"],
        ["晚餐", "虾仁 + 冬瓜 + 时蔬沙拉", 360, "🥗"],
    ],
    items: [
        ["西兰花", 120, 200, 500, 6.9, "克", "🥦"],
        ["鸡蛋", 3, 5, 15, 15.9, "枚", "🥚"],
        ["番茄", 180, 250, 500, 5.5, "克", "🍅"],
        ["牛奶", 150, 250, 950, 12.9, "毫升", "🥛"],
        ["白米", 1200, 400, 1500, 22, "克", "🍚"],
        ["鸡腿", 850, 300, 1000, 25, "克", "🍗"],
        ["胡萝卜", 350, 100, 300, 3, "克", "🥕"],
        ["虾仁", 420, 200, 400, 32, "克", "🍤"],
        ["全麦面包", 5, 2, 6, 8, "片", "🍞"],
        ["牛油果", 2, 1, 2, 16, "个", "🥑"],
        ["蘑菇", 200, 100, 200, 6, "克", "🍄"],
        ["玉米", 4, 2, 3, 12, "根", "🌽"],
        ["洋葱", 3, 1, 2, 5, "个", "🧅"],
        ["三文鱼", 280, 150, 200, 38, "克", "🐟"],
        ["苹果", 6, 3, 5, 15, "个", "🍎"],
        ["挂面", 800, 200, 500, 12, "克", "🍜"],
    ],
    expenses: [56, 83, 24, 45, 0, 0, 97, 62, 48, 46, 77, 0, 0, 109, 64, 51.5]
        .map((n, i) => [i + 1, [0, 0, 3, 2, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0, 0][i], n, ""])
        .filter((e) => e[2])
        .concat([
            [1, 2, 45, ""],
            [8, 2, 45, ""],
            [16, 2, 10, ""],
            [16, 3, 0, ""],
        ])
        .filter((e) => e[2]),
    extra: [],
});
let d = JSON.parse(localStorage.getItem("home-ai-dashboard-demo-v1") || "null") || init();
const spent = () => Math.round(sum(d.expenses.map((e) => e[2])) * 100) / 100,
    low = () => d.items.filter((i) => i[1] < i[2]),
    cal = () => sum(d.meals.map((i) => i[2])),
    bar = (t) => `<div class="bar"><i style="width:${Math.max(0, Math.min(t, 100))}%"></i></div>`;
function menu() {
    document.body.classList.toggle("open");
}
function go(k) {
    page = k;
    document.body.classList.remove("open");
    render();
    window.scrollTo(0, 0);
}
function note(s) {
    clearTimeout(tm);
    $("#toast").textContent = s;
    tm = setTimeout(() => ($("#toast").textContent = ""), 3000);
}
function render() {
    localStorage.setItem("home-ai-dashboard-demo-v1", JSON.stringify(d));
    document.body.classList.toggle("dark", d.dark);
    $("aside").innerHTML =
        `<div class="brand"><div class="logo">${icon("house")}</div>Home AI</div><nav>${nav.map((n, i) => (["我的家庭", "日常管理", "", "", "", "", "设备与服务", "", ""][i] ? `<small>${["我的家庭", "日常管理", "", "", "", "", "设备与服务"][i]}</small>` : "") + `<button class="${page == i ? "active" : ""}" onclick="go(${i})">${icon(keys[i])}${n}</button>`).join("")}</nav><footer><div class="flex"><div class="avatar">AI</div><div><b>演示用户</b><small>个人空间 · 演示</small></div></div></footer>`;
    $("main").innerHTML =
        `<header class="row"><div class="flex"><button class="mobile icon" aria-label="菜单" onclick="menu()">${icon("menu")}</button><div><div class="flex"><h1>${nav[page]}</h1><span class="tag">模拟数据</span></div><p>2026 年 12 月 16 日　星期三</p></div></div><div class="tools"><button class="icon" aria-label="切换主题" onclick="d.dark=!d.dark;render()">${icon(d.dark ? "sun" : "moon")}</button><button class="btn primary" aria-label="记一笔" onclick="expense()">${icon("plus")}<span>记一笔</span></button></div></header>` +
        [overview, meals, inventory, shopping, finance, health, ai, backup, system][page]() +
        `<div class="row space"><small>模拟数据 · 仅保存在当前浏览器</small><button class="link" onclick="reset()">重置演示</button></div>`;
    if ($("#chart")) draw();
}
function kpis() {
    const pct = (100 * spent()) / d.budget;
    return `<div class="kpis">${[
        [
            "本月支出",
            "wallet",
            money(spent()),
            "",
            `预算占比 ${pct.toFixed(1)}%`,
            4,
            "#10996d",
            "0,33 9,26 17,28 27,16 35,20 42,11 51,15 61,4",
        ],
        [
            "剩余预算",
            "receipt-text",
            money(d.budget - spent()),
            "",
            `总预算 ¥${fmt(d.budget)}`,
            4,
            "#8674dc",
            "0,6 8,10 16,8 24,20 33,14 43,24 53,20 61,28",
        ],
        [
            "今日摄入",
            "flame",
            fmt(cal()),
            "kcal",
            "已记录 " + d.meals.length + " 餐",
            5,
            "#ed9341",
            "0,28 9,24 18,8 26,19 33,16 41,29 50,18 61,6",
        ],
        [
            "食材库存",
            "boxes",
            d.items.length,
            "种",
            low().length + " 种待补货",
            2,
            "#489ed9",
            "0,26 9,12 17,18 26,9 35,26 44,16 52,21 61,12",
        ],
    ]
        .map(
            ([k, i, n, u, b, p, c, pts]) =>
                `<button class="card kpi" onclick="go(${p})"><div class="khead"><span class="tile" style="--t:${c}">${icon(i)}</span>${k}</div><div class="value">${n}<em>${u}</em></div><small ${p == 2 ? 'style="color:var(--orange)"' : ""}>${b}</small><svg class="spark" aria-hidden="true" viewBox="0 0 62 40"><defs><linearGradient id="${i}" x2="0" y2="1"><stop stop-color="${c}" stop-opacity=".23"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs><polygon points="${pts} 61,39 0,39" fill="url(#${i})"/><polyline points="${pts}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/></svg></button>`,
        )
        .join("")}</div>`;
}
function trend() {
    return `<section class="grid"><div class="card"><div class="row"><h2>支出趋势</h2><div class="seg">${["近 7 天", "近 30 天"].map((l, i) => `<button class="${period == i ? "sel" : ""}" onclick="period=${i};render()">${l}</button>`).join("")}</div></div><div class="legend"><span><i class="dot" style="--t:var(--line)"></i>每日支出（元）</span><span>┄ 日均支出</span></div><div id="chart" class="plot"></div></div>${donut()}</section>`;
}
function donut() {
    let n = spent(),
        start = 0,
        v = labels.map((_, i) => sum(d.expenses.filter((e) => e[1] == i).map((e) => e[2])));
    let fill = v
        .map((a, i) => {
            let b = start;
            start += (100 * a) / n;
            return `${colors[i]} ${b}% ${Math.max(b, start - 0.45)}%,var(--paper) ${Math.max(b, start - 0.45)}% ${start}%`;
        })
        .join(",");
    return `<div class="card"><div class="row"><h2>支出构成</h2><small>本月</small></div><div class="ring" style="--fill:conic-gradient(${fill})"><div><small>总支出</small><strong style="font-size:${n > 9999 ? 17 : 23}px">${money(n)}</strong></div></div><div class="donutlist">${v.map((a, i) => `<div class="entry" title="${money(a)}"><span><i class="dot" style="--t:${colors[i]}"></i>${labels[i]}</span><b>${Math.round((a / n) * 100)}%</b></div>`).join("")}</div></div>`;
}
function draw() {
    const el = $("#chart"),
        w = el.clientWidth,
        h = el.clientHeight,
        n = period ? 30 : 7,
        vals = Array.from({ length: n }, (_, i) => {
            let day = 17 - n + i;
            return day < 1
                ? [29, 64, 110, 43, 72, 34, 10, 82, 120, 29, 60, 55, 80, 28][day + 13]
                : sum(d.expenses.filter((e) => e[0] === day).map((e) => e[2]));
        }),
        max = Math.ceil(Math.max(...vals) / 40) * 40,
        avg = sum(vals) / n,
        X = (i) => 38 + ((w - 60) * i) / (n - 1),
        Y = (v) => h - 30 - ((h - 45) * v) / max,
        date = (i) => {
            let a = 17 - n + i;
            return a > 0 ? "12/" + a : "11/" + (30 + a);
        },
        path = vals
            .map((v, i) =>
                i
                    ? `C${X(i - 0.55)} ${Y(vals[i - 1])} ${X(i - 0.45)} ${Y(v)} ${X(i)} ${Y(v)}`
                    : `M38 ${Y(v)}`,
            )
            .join(" ");
    el.innerHTML = `<svg role="img" aria-label="每日支出，日均${money(avg)}"><defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="#17ba87" stop-opacity=".26"/><stop offset="1" stop-color="#17ba87" stop-opacity=".015"/></linearGradient></defs>${[0, 1, 2, 3, 4].map((i) => `<path d="M38 ${Y((i * max) / 4)}H${w - 17}" stroke="var(--edge)" stroke-dasharray="4 4"/><text x="29" y="${Y((i * max) / 4) + 4}" text-anchor="end">${(i * max) / 4}</text>`).join("")}<path d="${path}V${Y(0)}H38Z" fill="url(#area)"/><path d="M38 ${Y(avg)}H${w - 20}" stroke="var(--mut)" stroke-dasharray="5 5"/><path d="${path}" stroke="var(--line)" stroke-width="3" fill="none"/>${vals.map((v, i) => `<circle cx="${X(i)}" cy="${Y(v)}" r="${period ? 2 : 4}" fill="var(--paper)" stroke="var(--line)" stroke-width="2"/>${(period ? i % 6 === 0 || i === 29 : w > 360 || i % 2 === 0) ? `<text text-anchor="middle" x="${X(i)}" y="${h - 4}">${date(i)}</text>` : ""}`).join("")}</svg><div class="tip"></div>`;
    el.onpointermove = el.onpointerdown = (e) => {
        let i = Math.max(
            0,
            Math.min(
                n - 1,
                Math.round(((e.clientX - el.getBoundingClientRect().left - 38) / (w - 60)) * (n - 1)),
            ),
        );
        $(".tip").style.cssText = `display:block;left:${Math.max(0, Math.min(X(i) - 64, w - 145))}px`;
        $(".tip").textContent = date(i) + " · " + money(vals[i]);
    };
    el.onpointerleave = () => ($(".tip").style.display = "none");
}
window.onresize = () => {
    if ($("#chart")) draw();
};
const title = (s, label = "", fn = "") =>
        `<div class="row"><h2>${s}</h2>${label ? `<button class="link" onclick="${fn}">${label}</button>` : ""}</div>`,
    card = (s, content, label, fn) => `<section class="card">${title(s, label, fn)}${content}</section>`,
    item = (a, b, c = "") => `<div class="item">${a}<div class="grow">${b}</div>${c}</div>`,
    tile = (k) => `<div class="tile" style="--t:var(--green)">${icon(k)}</div>`,
    btn = (s, fn) => `<button class="btn" onclick="${fn}">${s}</button>`;
function mealList(edit) {
    return d.meals
        .map(([m, s, n, e], i) =>
            item(
                img(e),
                `<strong>${m}</strong><br><small>${txt(s)}</small>`,
                `<div class="end">${fmt(n)} kcal${edit ? `<br><button class="link" onclick="editMeal(${i})">修改</button>` : ""}</div>`,
            ),
        )
        .join("");
}
function stocks(arr, change = false) {
    return (
        arr
            .map((a) =>
                item(
                    img(a[6]),
                    `<strong>${a[0]}</strong><br><small>剩余 ${a[1]} ${a[5]}</small>`,
                    `${a[1] < a[2] ? '<span class="tag warn">待补货</span>' : '<span class="tag">充足</span>'}${change ? btn("盘点", `stock(${d.items.indexOf(a)})`) : ""}`,
                ),
            )
            .join("") || '<p class="space">目前无需补货</p>'
    );
}
function overview() {
    return (
        kpis() +
        trend() +
        `<div class="grid">${card("今日饮食", mealList(false), "查看详情", "go(1)")}${card("待补货食材", stocks(low()), "采购清单", "go(3)")}</div>` +
        card(
            "设备与备份",
            item(
                tile("database-backup"),
                `台式机 · ${d.online ? "在线" : "离线"}<br><small>最近模拟备份 ${d.logs[0]}</small>`,
                btn("管理备份", "go(7)"),
            ),
        )
    );
}
function meals() {
    return `<div class="grid">${card("今日实际饮食", mealList(true) + `<div class="row space">合计 <b>${fmt(cal())} kcal</b></div>`, "添加加餐", "editMeal(-1)")}${card("本周用餐计划", ["周一　食堂 / 鸡腿 + 西兰花", "周二　便当 / 番茄 + 牛肉 + 豆腐", "周三　便当 / 虾仁 + 冬瓜 + 沙拉", "周四　便当 / 鸡丁 + 甜椒 + 玉米", "周五　便当 / 三文鱼 + 蘑菇", "周六　外食 / 外食", "周日　待定 / 待定"].map((t) => item("", t)).join("") + '<p class="space mut">午餐 / 晚餐 · 便当沿用前一晚菜品</p>')}</div>`;
}
function inventory() {
    return card(
        "食材盘点",
        `<div class="space seg">${["全部", "待补货"].map((s, i) => `<button class="${filter === i ? "sel" : ""}" onclick="filter=${i};render()">${s}</button>`).join("")}</div>` +
            stocks(filter ? low() : d.items, true),
    );
}
function shopping() {
    return card(
        "今日采购清单",
        low()
            .map((a) =>
                item(
                    img(a[6]),
                    `${a[0]} · ${a[3]} ${a[5]}<br><small>模拟超市报价</small>`,
                    money(a[4]) + btn("收货", `buy(${d.items.indexOf(a)})`),
                ),
            )
            .join("") +
            `<div class="row space">预计合计 <b>${money(sum(low().map((i) => i[4])))}</b></div><p class="mut space">按一包规格补货。确认已付款并收货后，模拟库存和本月支出一起更新。</p>`,
    );
}
function finance() {
    return (
        trend() +
        card(
            "本月流水",
            `<div class="space">预算 ${money(d.budget)} · 余额 ${money(d.budget - spent())}</div>` +
                bar((spent() / d.budget) * 100) +
                [...d.expenses]
                    .reverse()
                    .sort((a, b) => b[0] - a[0])
                    .map(([t, k, n, m]) =>
                        item(
                            `<i class="dot" style="--t:${colors[k]}"></i>`,
                            `12/${t}　${txt(m || labels[k])}`,
                            money(n),
                        ),
                    )
                    .join(""),
            "调整预算",
            "budget()",
        )
    );
}
function health() {
    return `<div class="grid">${card("今日热量分布", d.meals.map((a) => `<div class="row space">${a[0]} <b>${a[2]} kcal</b></div>` + bar((a[2] / Math.max(1, cal())) * 100)).join("") + `<b>合计 ${fmt(cal())} kcal</b>`, "修改饮食", "go(1)")}${card(
        "运动与睡眠",
        [
            ["步数", "8,426 步"],
            ["睡眠", "7 小时 32 分"],
            ["活动时间", "48 分钟"],
        ]
            .map((a) => item(tile("activity"), ...a))
            .join("") + '<p class="notice space">演示数据，未连接健康设备。</p>',
    )}</div>`;
}
function ai() {
    return card(
        "微信助手 · 模拟问答",
        `<p class="mut space">选择一个问题，按本地演示数据回答。未调用 ChatGPT 或发送微信。</p><div class="flex action">${["家里缺什么？", "本月还剩多少钱？", "今天吃了多少？"].map((s, i) => btn(s, `ask(${i})`)).join("")}</div><div id="reply" class="notice space">选择上方问题查看回答。</div>`,
    );
}
function ask(i) {
    $("#reply").textContent = [
        low().length
            ? "建议补货：" +
              low()
                  .map((a) => a[0])
                  .join("、")
            : "库存充足",
        "本月预算余额 " + money(d.budget - spent()),
        "已记录 " + cal() + " kcal",
    ][i];
}
function backup() {
    return `<div class="grid">${card("台式机 · 1 TB 机械硬盘", `<div class="value">${d.online ? "在线" : "离线"}</div><p class="mut">待传快照 ${d.queue} 份 · 最近完成 ${d.logs[0]}</p><div class="flex action"><button class="btn primary" onclick="send()">模拟备份</button>${btn(d.online ? "模拟断开" : "模拟上线", "toggle()")}</div><p class="notice space">仅演示状态变化。离线时暂存任务，重新上线后自动补传。不会访问设备或生成真实数据库快照。</p>`)}${card("模拟备份记录", (d.queue ? item(tile("clock"), "等待连接", d.queue + " 份") : "") + d.logs.map((s) => item(tile("circle-check"), s, "已完成")).join(""))}</div>`;
}
function send() {
    d.queue++;
    sync();
}
function toggle() {
    d.online = !d.online;
    sync();
}
function sync() {
    let n = d.queue;
    if (d.online && n) {
        while (d.queue > 0) {
            d.logs.unshift("12/16  " + new Date().toLocaleTimeString("zh-CN", { hour12: false }));
            d.queue--;
        }
        note("模拟传输完成 · " + n + " 份");
    } else if (n) note("台式机离线，已加入队列");
    render();
}
function system() {
    return `<div class="grid">${card(
        "树莓派 5 · 模拟负载",
        [
            ["CPU 使用率", 12, "12%"],
            ["内存", 26, "2.1 / 8 GB"],
            ["MicroSD", 32, "32%"],
            ["处理器温度", 49, "45 °C"],
        ]
            .map(([k, v, f]) => `<div class="row space">${k}<b>${f}</b></div>` + bar(v))
            .join(""),
    )}${card("服务状态 · 模拟", ["OpenClaw Gateway", "微信通道", "ChatGPT", "SQLite"].map((s) => item(tile("server"), s, '<span class="tag">正常</span>')).join("") + item(tile("archive"), "备份主机", d.online ? "在线" : "离线"), "备份管理", "go(7)")}</div>`;
}
const dlg = $("dialog");
function form(name, content, save, ok = "保存") {
    dlg.innerHTML = `<form>${title(name, "关闭", "dlg.close()")}${content}<button class="btn primary full space" type="submit">${ok}</button></form>`;
    dlg.querySelector("button").type = "button";
    dlg.querySelector("form").onsubmit = (e) => {
        e.preventDefault();
        save(new FormData(e.target));
        dlg.close();
        render();
        note("演示数据已更新");
    };
    dlg.showModal();
}
const num = (label, v, step = ".01", min = 0) =>
    `<label>${label}<input required type="number" min="${min}" step="${step}" name="n" max="99999" value="${v}"></label>`;
const field = (v) =>
    `<label>内容<input name="m" maxlength="55" required pattern=".*\\S.*" value="${txt(v).replaceAll('"', "&quot;")}"></label>`;
function editMeal(i) {
    let a = d.meals[i] || ["加餐", "", 0, "🍎"];
    form(a[0], field(a[1]) + num("摄入估算（kcal）", a[2], 1), (f) => {
        a[1] = f.get("m");
        a[2] = +f.get("n");
        if (i < 0) d.meals.push(a);
    });
}
function expense() {
    form(
        "记录今日支出",
        `<label>分类<select name="k">${labels.map((s, i) => `<option value="${i}">${s}</option>`).join("")}</select></label>` +
            num("金额（元）", "", ".01", 0.01) +
            `<label>备注（可选）<input name="m" maxlength="42"></label>`,
        (f) => d.expenses.push([16, +f.get("k"), +f.get("n"), f.get("m")]),
    );
}
function budget() {
    form("本月预算", num("金额（元）", d.budget, ".01", 0.01), (f) => (d.budget = +f.get("n")));
}
function stock(i) {
    let a = d.items[i];
    form(
        a[0] + " · 盘点",
        num("实际余量（" + a[5] + "）", a[1], 1) +
            `<small>补货线 ${a[2]} ${a[5]}，盘点只调整余量。</small>`,
        (f) => (a[1] = +f.get("n")),
    );
}
function buy(i) {
    let a = d.items[i];
    form(
        "确认付款和收货",
        `<p class="space">${a[0]} +${a[3]} ${a[5]}</p>` + num("实付金额（元）", a[4]),
        (f) => {
            d.expenses.push([16, 0, +f.get("n"), a[0]]);
            a[1] += a[3];
        },
        "确认模拟收货",
    );
}
function reset() {
    form(
        "重置演示",
        `<p class="space">清除本浏览器中对演示数据的修改并恢复初始值？</p>`,
        () => (d = init()),
        "确认重置",
    );
}
render();
