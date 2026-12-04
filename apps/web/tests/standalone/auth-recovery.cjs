/* Run against real source modules, no Next server. Framework and Cloudflare
 * context are stubs; this is not a replacement for HTTP integration tests. */
const assert=require('node:assert/strict');
const fs=require('node:fs'); const os=require('node:os'); const path=require('node:path');
const Module=require('node:module'); 
const ts=require('typescript');
const app=path.resolve(__dirname,'../..'), repo=path.resolve(app,'../..');
const original=Module._resolveFilename, load=Module._load;
const jar=new Map();
Module._resolveFilename=function(id,parent,...rest){
  if(id.startsWith('@/'))id=path.join(app,'src',id.slice(2));
  else if(id.startsWith('@edgepress/core/'))id=path.join(repo,'packages/core/src',id.slice('@edgepress/core/'.length));
  return original.call(this,id,parent,...rest);
};
Module._load=function(id,parent,...rest){
  if(id==='server-only')return {};
  if(id==='next/headers')return {cookies:async()=>({get:k=>jar.has(k)?{value:jar.get(k)}:undefined,set:(k,v)=>jar.set(k,v),delete:k=>jar.delete(k)})};
  if(id==='@opennextjs/cloudflare')return {getCloudflareContext:()=>{throw Error('no Cloudflare context in local test')}};
  return load.call(this,id,parent,...rest);
};
require.extensions['.ts']=(mod,filename)=>{
  const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{fileName:filename,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  mod._compile(code,filename);
};
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'edgepress-tests-'));
Object.assign(process.env,{EDGEPRESS_STORAGE:'fs',DATA_DIR:dir,ADMIN_SECRET:'local-test-secret-never-use-in-production-0123456789',EDGEPRESS_LEGACY_ADMIN_SECRET:'legacy-test-only'});
delete process.env.ADMIN_PASSWORD; delete process.env.SUPERADMIN_PASSWORD;
let count=0;
async function check(label,fn){await fn();count++;console.log('PASS',label);}
const {createHmac}=require('node:crypto');
const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function totp(secret,step){let bits='';for(const c of secret.replace(/=+$/,'').toUpperCase())bits+=B32.indexOf(c).toString(2).padStart(5,'0');const key=Buffer.from(bits.match(/.{8}/g).map(b=>parseInt(b,2)));const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(step));const x=createHmac('sha1',key).update(msg).digest();const o=x[19]&15;return String((x.readUInt32BE(o)&0x7fffffff)%1e6).padStart(6,'0');}
const now=()=>Math.floor(Date.now()/30000);
async function main(){
  const auth=require(path.join(app,'src/lib/admin-auth.ts')); const storage=require(path.join(repo,'packages/core/src/storage.ts'));
  const pw='owner-password-123456'; let codes, secret;
  await check('owner setup and sign-in',async()=>{assert.equal(await auth.completeSetup(pw),true);await auth.setAuthCookie('super',pw);assert.equal(await auth.getRole(),'super');});
  await check('2FA enrolment returns 10 recovery codes, stores only hashes, enrolment code cannot be replayed',async()=>{
    secret=(await auth.startTotpSetup('owner')).secret; codes=await auth.confirmTotp(totp(secret,now()));
    assert.equal(codes.length,10); const raw=JSON.stringify(await storage.readJsonDoc('admin-config.json',{}));
    for(const c of codes)assert.ok(!raw.includes(c));
    assert.equal(await auth.verifyOwnerTotp(totp(secret,now())),false);
    assert.equal(await auth.verifyOwnerTotp(totp(secret,now()+1)),true);});
  await check('recovery code is single-use and case/dash-insensitive; regeneration invalidates old codes',async()=>{
    assert.equal(await auth.verifyOwnerTotp(codes[0]),true); assert.equal(await auth.verifyOwnerTotp(codes[0]),false);
    assert.equal(await auth.verifyOwnerTotp(codes[1].replace('-','').toUpperCase()),true);
    const fresh=await auth.regenerateRecoveryCodesForCurrent(); assert.equal(await auth.verifyOwnerTotp(codes[2]),false); assert.equal(await auth.verifyOwnerTotp(fresh[0]),true);});
  const route=require(path.join(app,'src/app/api/emergency-reset/route.ts'));
  const call=(t,b)=>route.POST(new Request('http://x/api/emergency-reset',{method:'POST',headers:{'content-type':'application/json',...(t?{authorization:'Bearer '+t}:{})},body:JSON.stringify(b)}));
  await check('emergency reset: off without a long token; rejects wrong token; disables 2FA and resets password',async()=>{
    delete process.env.EDGEPRESS_RESET_TOKEN; assert.equal((await call('x'.repeat(40),{action:'disable-2fa'})).status,404);
    const t='reset-token-'+'x'.repeat(32); process.env.EDGEPRESS_RESET_TOKEN=t;
    assert.equal((await call('bad'+t,{action:'disable-2fa'})).status,401); assert.equal(await auth.isTotpEnabled(),true);
    assert.equal((await call(t,{action:'disable-2fa'})).status,200); assert.equal(await auth.isTotpEnabled(),false); assert.equal(await auth.getRole(),null);
    assert.equal((await call(t,{action:'set-password',password:'brand-new-password-987'})).status,200);
    assert.equal(await auth.verifyCredentials(undefined,pw),null); assert.equal(await auth.verifyCredentials(undefined,'brand-new-password-987'),'super');});
  console.log(count+' auth-recovery checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{require(path.join(repo,'packages/core/src/sqlite-kv.ts')).closeSqliteKV();fs.rmSync(dir,{recursive:true,force:true});});
