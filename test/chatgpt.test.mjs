import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chatService} from '../server/chatgpt.mjs';
const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
function rig(t){
 const dir=mkdtempSync(join(tmpdir(),'chat-test-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const r={scope:'chatgpt.tokens.use.direct',mode:'ok',requests:0};
 async function request(url,opts){
  r.requests++;
  if(url.endsWith('/oauth/token')){
   const now=Math.floor(Date.now()/1000);
   r.challenge=createHash('sha256').update(opts.body.get('code_verifier')).digest('base64url');
   const payload=encode({alg:'RS256',kid:'k'})+'.'+encode({nonce:r.nonce,sub:'test',iss:'https://auth.openai.com',aud:'app',iat:now,exp:now+60});
   const id_token=payload+'.'+sign('RSA-SHA256',Buffer.from(payload),privateKey).toString('base64url');
   return Response.json({id_token,scope:r.scope,access_token:'secret-access',expires_in:3600});
  }
  if(url.endsWith('jwks.json'))return Response.json({keys:[{kid:'k',...publicKey.export({format:'jwk'})}]});
  if(url.endsWith('/models'))return Response.json({models:[{visibility:'list',slug:'test'},{visibility:'hidden',slug:'hidden'}]});
  r.sent=JSON.parse(opts.body);
  if(r.mode==='limit')return new Response('',{status:429});
  return new Response('data: {"type":"response.output_text.delta","delta":"你好"}\r\n\r\n'+(r.mode==='ok'?'data: {"type":"response.completed"}\n\n':''));
 }
 const service=chatService(dir,'http://127.0.0.1:4173',request);
 r.call=(action,args={})=>service('session',{action,...args});
 r.start=async()=>{
  const p=new URL((await r.call('start')).url).searchParams;
  r.nonce=p.get('nonce');r.state=p.get('state');r.params=p;
 };
 r.finish=()=>r.call('finish',{state:r.state,client_id:'app',code:'code'});
 r.ask=()=>r.call('ask',{model:'test',input:[{role:'user',content:'hello'}]});
 r.file=join(dir,'chatgpt.json');
 return r;
}
test('local plan login, selected model, completed stream and disconnection',async t=>{
 const r=rig(t);await r.start();await r.finish();
 assert.equal(r.challenge,r.params.get('code_challenge'));
 assert.equal(r.params.get('redirect_uri'),'http://127.0.0.1:4173/auth/callback');
 assert.doesNotMatch(readFileSync(r.file,'utf8'),/secret-access/);
 assert.equal((await r.call('status')).models.length,1);
 await assert.rejects(r.finish(),/无效/);
 assert.equal((await r.ask()).text,'你好');
 assert.deepEqual(r.sent,{model:'test',store:false,stream:true,input:[{role:'user',content:'hello'}]});
 r.mode='limit';const count=r.requests;
 await assert.rejects(r.ask(),/使用限制/);assert.equal(r.requests,count+1);
 r.mode='cut';await assert.rejects(r.ask(),/中断/);
 await r.call('disconnect');await assert.rejects(r.ask(),/连接/);
 await r.start();assert.equal(r.params.get('client_id'),'app');
});
test('reject wrong state, declined permission, invalid nonce and identity-only login',async t=>{
 const r=rig(t);await r.start();
 await assert.rejects(r.call('finish',{state:'other'}),/无效/);
 await assert.rejects(r.call('finish',{state:r.state,error:'access_denied'}),/取消/);
 assert.equal(r.requests,0);
 await r.start();r.nonce='other';await assert.rejects(r.finish(),/身份验证/);
 await r.start();r.scope='openid';await assert.rejects(r.finish(),/订阅额度/);
 await assert.rejects(r.ask(),/连接/);
});

import {promptFor,coachPage} from '../public/coach.js';
import {state} from '../public/client.js';
import {monday} from '../public/model.js';
test('summary is opt-in, escaped and omits notes',()=>{
 state.records=[{kind:'task',week:monday(),title:'<example>',description:'private-note'}];
 const html=coachPage();
 assert.match(html,/&lt;example&gt;/);assert.doesNotMatch(html,/private-note|name="share" checked/);
 const f={elements:{question:{value:'why'},share:{checked:false}},querySelector:()=>({textContent:'weekly-data'})};
 assert.doesNotMatch(promptFor(f),/weekly-data/);
 f.elements.share.checked=true;assert.match(promptFor(f),/weekly-data/);
 state.records=[];
});

import {coachTurn} from '../public/coach.js';
import {pageInfo} from '../public/client.js';
import {adminAction} from '../public/admin.js';
test('coach renders safe Markdown and keeps user text literal',()=>{
 const html=coachTurn({question:'<img> **q**',reply:'### 复盘\n\n1. **完成**\n2. 复习\n\n<script>bad()</script>'});
 assert.match(html,/&lt;img&gt; \*\*q\*\*/);
 assert.match(html,/<h5>复盘<\/h5>/);
 assert.match(html,/<ol><li><strong>完成<\/strong>/);
 assert.doesNotMatch(html,/<script>/);
});
test('coach data dialogs work without ChatGPT authorization',async t=>{
 assert.equal(pageInfo.manage,undefined);
 const html=coachPage();
 assert.match(html,/data-a="export-data"/);
 assert.match(html,/data-a="backup-tools"/);
 assert.doesNotMatch(html,/导入修改方案|访问令牌|操作历史/);
 const dialog={open:true};
 globalThis.document={querySelector:()=>dialog};t.after(()=>{delete globalThis.document});
 await adminAction('export-data');
 assert.match(dialog.innerHTML,/name="format"><option value="json">JSON/);
 assert.match(dialog.innerHTML,/Markdown.*CSV/);
 await adminAction('backup-tools');
 assert.match(dialog.innerHTML,/下载完整备份.*预览恢复/);
});
