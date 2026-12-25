// Dedicated browser-test entry point; there is no production/test mode env
// that can leak mail links through HTTP. Transport writes only to a private,
// synthetic fixture file, never a real recipient or service.
import {appendFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createApplication} from '../src/app.ts';
import {openPostgresStore,postgresConfig} from '../src/postgres-store.ts';
import {openAuthStore} from '../src/auth-store.ts';
import {gatewayConfig} from '../src/gateway-auth.ts';
const sink=process.env.SOCIAL_ACCOUNT_TEST_MAIL_FILE;
if(process.env.SOCIAL_DB_NAME!=='socialpublish_account_browser_test'||!sink||!isAbsolute(sink))throw new Error('Browser fixture requires dedicated database and sink');
const pg=postgresConfig(process.env),store=await openPostgresStore(pg),auth=await openAuthStore(pg,{
 origin:'https://social.example.test',key:randomBytes(32),transport:async(id,message)=>{
  if(!message.email.endsWith('@example.test'))throw new Error('Non-fixture recipient');
  await appendFile(sink,JSON.stringify({id,message})+'\n',{encoding:'utf8',mode:0o600});
 },
});
const gateway=gatewayConfig(process.env);if(gateway?.mode!=='local')throw new Error('Browser fixture requires private local gateway');
const app=await createApplication(store,gateway,auth);app.enableShutdownHooks(['SIGINT','SIGTERM']);await app.listen(3001,'127.0.0.1');auth.startMailWorker();
