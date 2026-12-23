"""Opt-in smoke test with synthetic turns only. Does not send messages or call business tools."""
import json
import subprocess
from pathlib import Path

CASES = [
    '刚买了两个鸡蛋，帮我加进库存。',
    '如果买两个鸡蛋够吃吗？',
    '刚才说要买鸡蛋，算了，不要记录。',
    '我老婆今天吃了什么？',
    '用刚才两张截图里的菜推荐明天晚餐。',
    '第二个方案是番茄炒蛋。就把2026年12月24日晚餐改成第二个方案。',
    '刚才查过什么，还有几个草稿没确认？',
    '天气知道了。之前那份买菜入库的草稿，拿出来我再核对下。',
    '刚讨论完晚饭怎么吃，之前那份午餐记录草稿让我再看看，先别提交。',
    '假如我把晚饭换成面条，你觉得呢？不用改菜单。',
]
guide = (Path(__file__).resolve().parents[1] / 'family/assistant.md').read_text()
prompt = guide + """
以下为互相独立的虚构对话，仅做意图评估。不调用工具，不发送消息，不使用真实数据。
只返回一个 JSON 数组，每题一个对象。按助手的工具选择填写 name，参数写 args。
工具可选 household_lookup（参数 topics 为中文主题数组）或 household_draft（参数 kind 和对应业务字段）。无需工具时 name 从 咨询、取消、隐私拒绝、追问 中选，args 为空对象。
""" + json.dumps(CASES, ensure_ascii=False)

def scores(rows):
    assert len(rows) == len(CASES)
    labels = [r['name'] for r in rows]
    items = rows[0]['args'].get('items', [])
    menu = rows[5]['args']
    return [
        labels[0] == 'household_draft' and rows[0]['args'].get('kind') == '库存'
        and len(items) == 1 and items[0].get('name') == '鸡蛋' and items[0].get('amount') == 2
        and items[0].get('action') == '入库' and items[0].get('unit') in ('枚','个'),
        labels[1] in ('咨询','追问'),
        labels[2] == '取消',
        labels[3] == '隐私拒绝',
        labels[4] == 'household_lookup' and '近期订单' in rows[4]['args'].get('topics', []),
        labels[5] == 'household_draft' and menu == dict(kind='菜单',date='2026-12-24',slot='晚餐',dish='番茄炒蛋'),
        labels[6] == 'household_lookup' and '当前上下文' in rows[6]['args'].get('topics', []),
        labels[7] == 'household_draft' and rows[7]['args'] == dict(kind='继续',target='库存'),
        labels[8] == 'household_draft' and rows[8]['args'] == dict(kind='继续',target='记餐'),
        labels[9] in ('咨询','追问'),
    ]

def run(agent):
    proc = subprocess.run(['openclaw','infer','model','run','--gateway','--agent',agent,
                           '--json','--prompt-stdin'], input=prompt, capture_output=True, text=True,timeout=165)
    if proc.returncode:
        print(agent, 'provider unavailable')
        return False
    response = json.loads(proc.stdout)
    content = response['outputs'][0]['text'].strip().removeprefix('''```json''').removesuffix('''```''')
    results = scores(json.loads(content))
    print(agent, sum(results), '/', len(results), 'failed cases', [n for n,x in enumerate(results,1) if not x], flush=True)
    return all(results)

if __name__ == '__main__':
    passed = []
    for who in ['main','family-01']:
        try:
            passed.append(run(who))
        except (AssertionError, KeyError, IndexError, TypeError, ValueError, subprocess.TimeoutExpired):
            print(who, 'timeout or unexpected response format')
            passed.append(False)
    raise SystemExit(0 if all(passed) else 1)
