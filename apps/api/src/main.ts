import { createApplication } from './app.ts';
const port = Number(process.env.PORT ?? '3001');
if (!Number.isInteger(port) || port<1 || port>65535) throw new Error('Invalid PORT');
const app=await createApplication();
await app.listen(port,'127.0.0.1');
console.log(`SocialPublish API SIMULACIÓN LOCAL: http://127.0.0.1:${port}/v1/health (sin integraciones reales)`);
