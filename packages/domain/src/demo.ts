import { DemoStore, runBatch, summarize, type Publisher, type Platform } from './publication.ts';
const store = new DemoStore();
const batch = store.create({ workspaceId:'demo',mediaId:'asset-demo',mediaSha256:'a'.repeat(64),targets: (['instagram','facebook','tiktok','threads','youtube','bilibili'] as Platform[]).map(platform=>({platform,accountId:`demo-${platform}`,caption:'Demo sin publicación real',mode:platform==='tiktok'?'draft':'direct',consentedAt:'2026-12-24T00:00:00.000Z'})) },'demo-1');
const simulated: Publisher = { async submit({target,deliveryId}) { return {kind:target.mode==='draft'?'draft_ready':'published',externalId:`SIMULATED-${deliveryId}`}; } };
await runBatch(batch,{instagram:simulated,facebook:simulated,tiktok:simulated,threads:simulated,youtube:simulated,bilibili:simulated});
console.log('SIMULACIÓN LOCAL (no se llamó ninguna red social):',summarize(batch),batch.deliveries.map(x=>({network:x.target.platform,status:x.status})));
