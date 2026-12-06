/* Run against real source modules, no Next server. Framework and Cloudflare
 * context are stubs; this is not a replacement for HTTP integration tests. */
const assert=require('node:assert/strict');
const fs=require('node:fs'); const os=require('node:os'); const path=require('node:path');
const Module=require('node:module'); const {createHash}=require('node:crypto');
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
  // No network in these tests: host names "resolve" to a public documentation address (safe-fetch checks it).
  if(id==='node:dns/promises')return {lookup:async()=>[{address:'203.0.113.10',family:4}]};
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
async function main(){
  const media=require(path.join(app,'src/lib/media-security.ts'));
  const {safeHtml}=require(path.join(app,'src/lib/safe-html.ts'));
  const security=require(path.join(app,'src/lib/security.ts'));
  const booking=require(path.join(app,'src/lib/booking-store.ts'));
  const storage=require(path.join(repo,'packages/core/src/storage.ts'));
  const auth=require(path.join(app,'src/lib/admin-auth.ts'));
  await check('backup paths and private uploads are classified correctly',()=>{assert.equal(media.mediaAccess(['backups','edgepress-foo.json']),'deny');assert.equal(media.mediaAccess(['form-uploads','contact','abc.pdf']),'private');assert.equal(media.mediaAccess(['../secret.png']),'deny');assert.equal(media.mediaAccess(['abc.png']),'public')});
  await check('HTML disguised as image is rejected; known signatures accepted',()=>{assert.equal(media.mediaType(Buffer.from('<html>bad</html>')),null);assert.equal(media.mediaType(Buffer.from([137,80,78,71,13,10,26,10])),'image/png');assert.equal(media.mediaType(Buffer.from('%PDF-1.7')),'application/pdf')});
  await check('sanitizer reconstructs safe markup and removes executable attributes',()=>{const html=safeHtml('<p id="ok">Hello <img src="https://example.com/a.png" onerror="alert(1)"><a href="javascript:alert(1)">bad</a><script>alert(1)</script><svg onload="alert(1)"></svg></p>');assert.ok(html.includes('<p id="u-ok">'));assert.ok(html.includes('<img src="https://example.com/a.png">'));assert.ok(!/<script|<svg|onerror=|onload=|href="javascript:/i.test(html));assert.equal(safeHtml('<strong>hello</strong>'),'<strong>hello</strong>')});
  await check('encrypted archive authenticates data and rejects modified ciphertext',()=>{const backup={docs:{sample:'private'}};const sealed=security.sealBackup(backup);assert.equal(JSON.stringify(sealed).includes('private'),false);assert.deepEqual(security.openBackup(sealed),backup);assert.throws(()=>security.openBackup({...sealed,tag:Buffer.alloc(16).toString('base64')}))});
  await check('signed JSON-LD escapes a closing script tag',()=>assert.ok(!security.safeJson({x:'</script>'}).includes('<')));
  await check('setup rejects short passwords and permits only one owner',async()=>{assert.equal(await auth.completeSetup('short'),false);const result=await Promise.all([auth.completeSetup('owner-password-strong'),auth.completeSetup('other-password-strong')]);assert.equal(result.filter(Boolean).length,1);assert.equal(await auth.isSetupDone(),true)});
  await check('legacy SHA256 owner hash migrates on successful sign-in; old cookies are rejected',async()=>{const password='legacy-password-123';const legacy=createHash('sha256').update(password+process.env.EDGEPRESS_LEGACY_ADMIN_SECRET).digest('hex');await storage.writeJsonDoc('admin-config.json',{passwordHash:legacy,setupDone:true});jar.set('ms_admin',`super.${legacy}.0`);assert.equal(await auth.getRole(),null);assert.equal(await auth.verifyCredentials(undefined,password),'super');await auth.setAuthCookie('super',password);const cfg=await storage.readJsonDoc('admin-config.json',{});assert.match(cfg.passwordHash,/^pbkdf2-sha256\$\d+\$[a-f0-9]+\$[a-f0-9]{64}$/);assert.equal(await auth.getRole(),'super');assert.ok(!jar.get('edgepress_session').includes(legacy));});
  await check('tampered session and epoch-revoked session are rejected',async()=>{const valid=jar.get('edgepress_session');jar.set('edgepress_session',valid.slice(0,-4)+'xxxx');assert.equal(await auth.getRole(),null);jar.set('edgepress_session',valid);await auth.logoutEverywhere();assert.equal(await auth.getRole(),null)});
  await check('staff permissions are bound to ID and bookings require an independent grant', async () => {
    const password = 'shared-password-123';
    assert.equal(await auth.addAdminUser('Alice', password), true);
    assert.equal(await auth.addAdminUser('Bob', password), true);
    assert.equal(await auth.verifyCredentials(undefined, password), null);
    const { id } = (await auth.listAdminUsers()).find(user => user.label === 'Bob');
    await auth.setAuthCookie('admin', password, 'Bob');
    assert.equal(await auth.getAdminUsername(), 'Bob');
    assert.equal(await auth.hasAdminTab('leads'), false);
    assert.equal(await auth.setStaffTabPermissions(id, ['leads']), true);
    assert.equal(await auth.hasAdminTab('leads'), true);
    assert.equal(await auth.hasAdminTab('booking'), false);
    assert.equal(await auth.setStaffTabPermissions(id, ['booking']), true);
    assert.equal(await auth.hasAdminTab('leads'), false);
    assert.equal(await auth.hasAdminTab('booking'), true);
  });
  await check('legacy staff grants remain usable but never transfer to a replacement account', async () => {
    const password = 'shared-password-123';
    const legacy = { id: 'staff-legacy', label: 'Legacy', createdAt: '2025-01-01', passwordHash: await auth.hashPassword(password) };
    const users = await storage.readJsonDoc('admin-users.json', []);
    await storage.writeJsonDoc('admin-users.json', [...users, legacy]);
    const cfg = await storage.readJsonDoc('admin-config.json', {});
    await storage.writeJsonDoc('admin-config.json', { ...cfg, tabPermissions: { Legacy: ['leads'] } });
    await auth.setAuthCookie('admin', password, 'Legacy');
    assert.equal(await auth.hasAdminTab('leads'), true);
    assert.equal(await auth.removeAdminUser(legacy.id), true);
    assert.equal(await auth.getRole(), null);
    assert.equal(await auth.setStaffTabPermissions(legacy.id, ['leads']), false);
    assert.equal(await auth.addAdminUser('Legacy', password), true);
    await auth.setAuthCookie('admin', password, 'Legacy');
    assert.equal(await auth.hasAdminTab('leads'), false);
  });
  const nextMonday=new Date(Date.now()+8*86400000);nextMonday.setUTCDate(nextMonday.getUTCDate()+((8-nextMonday.getUTCDay())%7));const date=nextMonday.toISOString().slice(0,10);
  async function bookingTests(){
    await booking.saveBookingConfig({enabled:true,slotMinutes:30,timeZone:'America/Toronto',bufferMinutes:15,services:[{id:'long',name:'Long service',duration:60,price:100}]});
    const results=await Promise.all(Array.from({length:8},(_,i)=>booking.createBooking({date,time:'09:00',name:`Client ${i}`,email:`client${i}@example.com`,serviceId:'long'})));
    assert.equal(results.filter(x=>!('error' in x)).length,1);
    const found=(await booking.getBookings()).find(b=>b.slot===`${date}T09:00`&&b.status==='confirmed');assert.ok(found);
    const slots=await booking.freeSlots(date,'long');assert.ok(!slots.includes('09:30'));assert.ok(!slots.includes('10:00'));assert.ok(slots.includes('10:30'));
    assert.equal(await booking.cancelBooking(found.id),true);assert.ok((await booking.freeSlots(date,'long')).includes('09:00'));
    assert.equal((await booking.createBooking({date:'2025-02-31',time:'09:00',name:'Invalid',email:'x@example.com'})).error,'Booking unavailable');
    await booking.saveBookingConfig({blockedDates:[date]});assert.deepEqual(await booking.freeSlots(date,'long'),[]);
  }
  await check('filesystem booking: eight simultaneous requests yield one confirmation; duration/buffer/cancellation/blocked date',()=>bookingTests());
  const sqliteDir=path.join(dir,'sqlite');fs.mkdirSync(sqliteDir);process.env.EDGEPRESS_STORAGE='sqlite';process.env.DATA_DIR=sqliteDir;
  await check('SQLite booking: eight simultaneous requests yield one confirmation; duration/buffer/cancellation/blocked date',()=>bookingTests());
  process.env.EDGEPRESS_STORAGE='fs';process.env.DATA_DIR=dir;
  await check('atomic update does not lose concurrent increments on filesystem',async()=>{await Promise.all(Array.from({length:16},()=>storage.atomicUpdate('counter.json',0,n=>({next:n+1,result:null}))));assert.equal(await storage.readJsonDoc('counter.json',0),16)});
  const nl=require(path.join(app,'src/lib/newsletter-store.ts'));
  const apiKeys=require(path.join(app,'src/lib/api-keys.ts'));
  const userAuth=require(path.join(app,'src/lib/user-auth.ts'));
  const hooks=require(path.join(app,'src/lib/webhooks.ts'));
  await check('newsletter requires confirmation and token is one-use',async()=>{const x=await nl.subscribe('reader@example.com');assert.ok(x.token);assert.equal((await nl.getSubscribers()).length,0);assert.equal(await nl.confirmSubscription(x.token),true);assert.equal(await nl.confirmSubscription(x.token),false);assert.equal((await nl.getSubscribers()).length,1);assert.equal(await nl.unsubscribeById((await nl.getSubscribers())[0].id,nl.unsubscribeToken(x.email)),true);assert.equal((await nl.getSubscribers()).length,0)});
  await check('newsletter concurrent consent writes preserve all subscriptions',async()=>{const subs=await Promise.all(Array.from({length:8},(_,i)=>nl.subscribe(`newsletter${i}@example.com`)));await Promise.all(subs.map(x=>nl.confirmSubscription(x.token)));assert.equal((await nl.getSubscribers()).length,8)});
  await check('API key has explicit scope and revocation is enforced',async()=>{const x=await apiKeys.createApiKey('Books',['draft:books']);assert.equal(await apiKeys.verifyApiKey(x.token,'draft:books'),true);assert.equal(await apiKeys.verifyApiKey(x.token,'draft:private'),false);assert.equal(await apiKeys.verifyApiKey(x.token,'site:status'),false);await apiKeys.revokeApiKey(x.key.id);assert.equal(await apiKeys.verifyApiKey(x.token,'draft:books'),false)});
  await check('registration uniqueness is atomic and registration does not issue session',async()=>{const x={name:'Example',email:'unique@example.com',password:'example-password-123',role:'customer'};const results=await Promise.all([userAuth.registerUser(x),userAuth.registerUser(x)]);assert.equal(results.filter(r=>r.user).length,1);assert.equal(jar.has('ep_site_session'),false);assert.ok(await userAuth.loginUser(x.email,x.password));});
  await check('webhook signature binds time and delivery ID',()=>{const a=hooks.webhookSignature('secret','123','id','body');assert.notEqual(a,hooks.webhookSignature('secret','124','id','body'));assert.notEqual(a,hooks.webhookSignature('secret','123','other','body'))});
  await check('webhook queue retries and reports delivery',async()=>{const originalFetch=global.fetch;process.env.EDGEPRESS_OUTBOUND_HOSTS='example.com';try{global.fetch=async()=>new Response('failure',{status:503});const hook=await hooks.addWebhook('https://example.com/webhook',['entry.created']);assert.ok(hook.id);await hooks.dispatchWebhook('entry.created',{id:'example'});let jobs=await hooks.listWebhookDeliveries();assert.equal(jobs[0].state,'pending');assert.equal(jobs[0].attempts,1);assert.equal(jobs[0].status,503);await storage.atomicUpdate('webhook-deliveries.json',[],list=>({next:list.map(j=>({...j,due:0})),result:null}));global.fetch=async()=>new Response('ok',{status:200});assert.equal(await hooks.runWebhookQueue(),1);jobs=await hooks.listWebhookDeliveries();assert.equal(jobs[0].state,'delivered');assert.equal(jobs[0].attempts,2);assert.equal('body' in jobs[0],false)}finally{global.fetch=originalFetch;delete process.env.EDGEPRESS_OUTBOUND_HOSTS}});
  console.log(`${count} standalone checks passed (Next cookie/context stubs; not a production integration run).`);
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(() => {
  require(path.join(repo, 'packages/core/src/sqlite-kv.ts')).closeSqliteKV();
  fs.rmSync(dir, { recursive: true, force: true });
});
