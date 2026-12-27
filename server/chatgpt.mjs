import {createHash,createPublicKey,verify,randomUUID} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {random,fail} from './common.mjs';

const issuer='https://auth.openai.com',resource='https://api.openai.com/v1';
const decode=s=>JSON.parse(Buffer.from(s,'base64url').toString());
function identity(jwt,keys,client,nonce){
 const parts=jwt.split('.');
 const [h,p,s]=parts,header=decode(h);
 const key=keys.find(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.use||k.use==='sig'));
 if(parts.length!==3||!header.kid||!key||header.alg!=='RS256'||
    !verify('RSA-SHA256',Buffer.from(h+'.'+p),createPublicKey({key,format:'jwk'}),Buffer.from(s,'base64url')))
   fail(403,'ChatGPT 签名验证失败。');
 const a=decode(p),now=Date.now()/1000,aud=[a.aud].flat();
 if(a.iss!==issuer||!aud.includes(client)||((aud.length>1||a.azp)&&a.azp!==client)||
    !Number.isFinite(a.exp)||a.exp<=now||!Number.isFinite(a.iat)||a.iat>now+5||
    (a.nbf!=null&&!(a.nbf<=now+5))||a.nonce!==nonce||typeof a.sub!=='string'||!a.sub)
   fail(403,'ChatGPT 身份验证失败，请重新连接。');
 return a;
}

async function answer(response){
 let buffer='',text='';
 for await(const chunk of response.body.pipeThrough(new TextDecoderStream())){
  buffer+=chunk;
  const lines=buffer.split('\n');buffer=lines.pop();
  for(const line of lines){
   if(!line.startsWith('data:'))continue;
   const data=line.slice(5).trim();
   if(!data||data==='[DONE]')continue;
   const e=JSON.parse(data);
   if(e.type==='response.output_text.delta'||e.type==='response.refusal.delta')text+=e.delta;
   if(e.type==='response.completed'&&text.trim())return {text};
   if(['response.failed','response.incomplete','error'].includes(e.type))
    fail(502,'回复未完成，请检查 ChatGPT 用量或稍后重试。');
  }
 }
 fail(502,'回复中断，请重试。');
}

// Only installation and registration metadata persist. Tokens stay in the local process.
export function chatService(dir,origin,request=fetch){
 const file=join(dir,'chatgpt.json'),redirect_uri=origin+'/auth/callback';
 let reg=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{host:'urn:uuid:'+randomUUID()};
 function save(next){
  const tmp=file+'.'+randomUUID();
  writeFileSync(tmp,JSON.stringify(next),{mode:0o600,flag:'wx'});
  renameSync(tmp,file);reg=next;
 }
 const connections=new Map();
 async function call(url,options={}){
  const r=await request(url,{redirect:'error',signal:AbortSignal.timeout(120000),...options});
  if(r.status===429)fail(429,'已达到使用限制，请查看 ChatGPT 用量。');
  if(!r.ok)fail(502,'ChatGPT 请求失败，请检查订阅权限或重新连接。');
  return r;
 }
 return async function chat(id,b){
  for(const [key,c] of connections)if(c.until<=Date.now())connections.delete(key);
  const c=connections.get(id);
  try{
   if(b.action==='disconnect'){connections.delete(id);return {}}
   if(b.action==='start'){
    if(!existsSync(file))save(reg);
    const state=random(),nonce=random(),verifier=random();
    connections.set(id,{state,nonce,verifier,client:reg.client,until:Date.now()+600000});
    const params=new URLSearchParams({client_id:reg.client||'dynamic_agent_client',
     ...(!reg.client?{agent_name_hint:'栈间'}:{}),ext_agent_host_id:reg.host,
     response_type:'code',redirect_uri,resource,state,nonce,
     scope:'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
     code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
    return {url:issuer+'/api/accounts/authorize?'+params};
   }
   if(b.action==='finish'){
    if(!c?.state||c.state!==b.state)fail(403,'登录请求无效或已过期。');
    delete c.state;
    const client=b.client_id??c.client;
    if(b.error||!b.code||typeof client!=='string'||!client||client==='dynamic_agent_client'||(c.client&&client!==c.client))
     fail(400,'授权取消或注册信息不完整。');
    const body=new URLSearchParams({grant_type:'authorization_code',code:b.code,client_id:client,
     code_verifier:c.verifier,redirect_uri,resource});
    const t=await (await call(issuer+'/api/accounts/oauth/token',{method:'POST',body})).json();
    const keys=await (await call(issuer+'/.well-known/jwks.json')).json();
    const a=identity(t.id_token,keys.keys,client,c.nonce);
    if(connections.get(id)!==c||c.until<=Date.now()||(reg.client&&(client!==reg.client||reg.sub!==a.sub)))
     fail(403,'连接已取消或账号不匹配。');
    save({host:reg.host,client,sub:a.sub});
    if(!t.scope?.split(' ').includes('chatgpt.tokens.use.direct')||!t.access_token||!(t.expires_in>0))
     fail(403,'请在授权时允许使用 ChatGPT 订阅额度。');
    connections.set(id,{token:t.access_token,email:a.email,until:Date.now()+t.expires_in*1000});
    return {};
   }
   if(!c?.token){
    if(b.action==='status')return {local:true};
    fail(403,'请先连接 ChatGPT，或重新登录。');
   }
   const headers={Authorization:'Bearer '+c.token};
   if(b.action==='status'){
    if(!c.models){
     const data=await (await call(resource+'/models',{headers})).json();
     c.models=data.models.filter(m=>m.visibility==='list').map(({slug,display_name})=>({slug,display_name}));
    }
    return {local:true,connected:true,email:c.email,models:c.models};
   }
   if(b.action!=='ask'||!c.models?.some(m=>m.slug===b.model)||!Array.isArray(b.input)||
      !b.input.length||b.input.length>7||b.input.length%2===0||b.input.some((m,i)=>
      m?.role!==(i%2?'assistant':'user')||typeof m.content!=='string'||!m.content.trim()||m.content.length>20000))
    fail(422,'请检查模型和消息长度，或清空对话重试。');
   if(c.busy)fail(409,'请等待上一条回复。');
   c.busy=true;
   try{
    const body=JSON.stringify({model:b.model,store:false,stream:true,
     input:b.input.map(({role,content})=>({role,content}))});
    return await answer(await call(resource+'/responses',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body}));
   }finally{c.busy=false}
  }catch(e){if(e.status)throw e;fail(502,'无法完成 ChatGPT 请求，请检查网络及登录状态。')}
 };
}
