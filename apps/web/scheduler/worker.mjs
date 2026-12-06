// Deploy separately; target is operator-configured and must be the trusted site.
const scheduler = { async scheduled(event,env,ctx){
  const site=new URL(env.SITE_URL); if(site.protocol!=="https:"||site.username||site.password||!env.CRON_SECRET)throw Error("Scheduler configuration missing");
  const jobs=event.cron==="0 9 * * 1"?[["/api/cron/digest","GET",env.CRON_SECRET]]:event.cron==="0 3 * * *"?[["/api/cron/followups","GET",env.CRON_SECRET]]:[["/api/cron/bookings","POST",env.CRON_SECRET],["/api/cron/webhooks","GET",env.CRON_SECRET],["/api/cron/records","POST",env.CRON_SECRET]];
  if(event.cron==="0 3 * * *"&&env.EDGEPRESS_BACKUP_TOKEN)jobs.push(["/api/admin/backup?archive=1","POST",env.EDGEPRESS_BACKUP_TOKEN]);
  ctx.waitUntil(Promise.all(jobs.map(async ([path,method,secret])=>{const res=await fetch(new URL(path,site),{method,headers:{Authorization:`Bearer ${secret}`},redirect:"error",signal:AbortSignal.timeout(30000)});if(!res.ok)throw Error(`Scheduled job ${path.split("?")[0]} failed: ${res.status}`);}))); 
}};

export default scheduler;
