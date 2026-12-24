import {openAuthStore,type PostgresAuthStore} from './auth-store.ts';
import {gatewayConfig} from './gateway-auth.ts';
import {createApplication} from './app.ts';
import {MemoryPublicationStore,StoreFailure,type DemoPublicationStore} from './demo-store.ts';
import {openPostgresStore,postgresConfig} from './postgres-store.ts';
let store:DemoPublicationStore|undefined,auth:PostgresAuthStore|null=null;
try{
 const port=Number(process.env.PORT??'3001');if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid PORT');
 const gateway=gatewayConfig(process.env);if(gateway?.mode==='container'&&port!==3001)throw new Error('Invalid gateway port');
 const persistence=process.env.SOCIAL_PERSISTENCE??'memory';
 if(persistence==='postgres')store=await openPostgresStore(postgresConfig(process.env));
 else if(persistence==='memory')store=new MemoryPublicationStore();else throw new StoreFailure('STORE_UNAVAILABLE');
 const authMode=process.env.SOCIAL_AUTH_MODE??'off';
 if(authMode==='local'){if(!gateway||persistence!=='postgres')throw new Error('Auth needs gateway + PostgreSQL');auth=await openAuthStore(postgresConfig(process.env));}else if(authMode!=='off')throw new Error('Invalid auth mode');
 const app=await createApplication(store,gateway,auth);app.enableShutdownHooks(['SIGINT','SIGTERM']);await app.listen(port,gateway?.mode==='container'?'0.0.0.0':'127.0.0.1');
 console.log(`SocialPublish API SIMULACIÓN LOCAL: http://127.0.0.1:${port}/v1/health (${persistence}; sin integraciones reales)`);
}catch{
 // Never print raw connection options, credentials or SQL errors.
 console.error('No se pudo iniciar la API de simulación. Revisá la configuración y el almacenamiento.');
 await store?.close().catch(()=>{});await auth?.close().catch(()=>{});process.exitCode=1;
}
