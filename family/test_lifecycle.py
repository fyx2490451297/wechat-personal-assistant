"""Exercise the actual administration CLI against a disposable home and fake QR provider."""
import json
import os
from pathlib import Path
import pty
import subprocess
import tempfile
import unittest


class Lifecycle(unittest.TestCase):
    def test_enrollment(self):
        with tempfile.TemporaryDirectory() as temp:
            home=Path(temp)
            root=home/'.openclaw'
            module=root/'npm/projects/test/node_modules/@tencent-weixin/openclaw-weixin'
            modules=module/'node_modules/openclaw/plugin-sdk'
            modules.mkdir(parents=True)
            (module/'dist/src/auth').mkdir(parents=True)
            (module/'package.json').write_text('{"version":"2.4.10"}')
            (root/'workspace').mkdir()
            (root/'agents/main/agent').mkdir(parents=True)
            config=root/'openclaw.json'
            config.write_text(json.dumps({'agents':{'entries':{'main':{
                'workspace':str(root/'workspace'),'agentDir':str(root/'agents/main/agent')}}}}))
            (modules/'account-id.js').write_text('exports.normalizeAccountId=id=>id;')
            (modules/'routing.js').write_text("""
exports.resolveAgentRoute=({cfg,channel,accountId,peer})=>{
 const agentId=cfg.bindings.find(b=>b.match.accountId===accountId).agentId;
 return {agentId,matchedBy:'binding.account',sessionKey:['agent',agentId,channel,accountId,'direct',peer.id].join(':')};
};
""")
            store=root/'openclaw-weixin/accounts'
            store.mkdir(parents=True)
            (store/'one.json').write_text('{"userId":"alice","token":"fixture"}')
            idx=root/'index'
            idx.write_text('["one"]')
            (module/'dist/src/auth/accounts.js').write_text("""
const fs=require('node:fs'),root=process.env.HOME+'/.openclaw/',index=root+'index';
const file=id=>root+'openclaw-weixin/accounts/'+id+'.json';
exports.listIndexedWeixinAccountIds=()=>JSON.parse(fs.readFileSync(index));
exports.loadWeixinAccount=id=>fs.existsSync(file(id))?JSON.parse(fs.readFileSync(file(id))):null;
exports.saveWeixinAccount=(id,a)=>fs.writeFileSync(file(id),JSON.stringify(a));
exports.registerWeixinAccountId=id=>{
 const cfg=JSON.parse(fs.readFileSync(root+'openclaw.json'));
 if(!cfg.bindings.some(b=>b.match.accountId===id))throw Error('route must be ready first');
 fs.writeFileSync(index,JSON.stringify([...exports.listIndexedWeixinAccountIds(),id]));
};
exports.unregisterWeixinAccountId=id=>fs.writeFileSync(index,JSON.stringify(exports.listIndexedWeixinAccountIds().filter(x=>x!==id)));
exports.clearWeixinAccount=id=>fs.unlinkSync(file(id));
""")
            (module/'dist/src/auth/login-qr.js').write_text("""
exports.startWeixinLoginWithQr=()=>({qrcodeUrl:'test'});
exports.displayQRCode=()=>{};
exports.waitForWeixinLogin=()=>({connected:true,botToken:'fixture',accountId:'two',userId:process.env.FAKE_USER});
""")
            tools=home/'.local/bin'
            tools.mkdir(parents=True)
            (tools/'systemctl').write_text('#!/bin/sh\nexit 0\n')
            (tools/'openclaw').write_text("""#!/usr/bin/env node
const fs=require('node:fs'),p=process.env.HOME+'/.openclaw/openclaw.json';
function merge(a,b){
 for(const [k,v] of Object.entries(b)){
  if(v===null) delete a[k];
  else if(typeof v==='object'&&!Array.isArray(v)) a[k]=merge(a[k]||{},v);
  else a[k]=v;
 }
 return a;
}
fs.writeFileSync(p,JSON.stringify(merge(JSON.parse(fs.readFileSync(p)),JSON.parse(fs.readFileSync(0)))));
""")
            for tool in tools.iterdir():
                tool.chmod(0o700)

            def run(command,who='bob',confirm='family-01',success=True):
                master,slave=pty.openpty()
                try:
                    env={'HOME':temp,'FAKE_USER':who,'PATH':os.environ['PATH']}
                    args=['bash','scripts/family.sh',command]
                    if command!='status':
                        args.append('family-01')
                    with subprocess.Popen(args,env=env,stdin=slave,stdout=slave,stderr=subprocess.PIPE) as proc:
                        os.write(master,(confirm+'\n').encode())
                        _,err=proc.communicate(timeout=15)
                        self.assertEqual(proc.returncode==0,success,err.decode())
                finally:
                    os.close(master)
                    os.close(slave)

            run('prepare')
            run('pair',who='alice',success=False)
            run('pair',confirm='cancel',success=False)
            self.assertEqual(json.loads(idx.read_text()),['one'])
            run('pair')
            run('status')
            self.assertEqual(json.loads(idx.read_text()),['one','two'])
            self.assertEqual(len(json.loads(config.read_text())['bindings']),2)
            run('remove')
            run('status')
            self.assertFalse((store/'two.json').exists())
            self.assertEqual(json.loads(idx.read_text()),['one'])
            self.assertNotIn('family-01',json.loads(config.read_text())['agents']['entries'])
            run('prepare',success=False)


if __name__=='__main__':
    unittest.main()
