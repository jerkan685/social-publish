import test from 'node:test';
import assert from 'node:assert/strict';
import {scanText,isSensitivePath,checkWorkflow} from './security-check.mjs';

test('recognizes synthetic high-confidence credentials without printing values',()=>{
 assert.ok(scanText('ghp_'+'A'.repeat(36)).includes('github_token'));
 assert.ok(scanText('-----BEGIN '+'PRIVATE KEY-----').includes('private_key'));
 assert.ok(scanText('client_secret="'+ 'X'.repeat(30)+'"').includes('embedded_secret'));
 assert.ok(scanText(JSON.stringify({client_secret:'X'.repeat(30)})).includes('embedded_secret'));
});
test('documented placeholder, fake simulation id and public references are not secrets',()=>{
 assert.deepEqual(scanText('client_secret="<your secret>" SIMULATED-123 https://example.com'),[]);
});
test('reject sensitive files but permits a documented env example',()=>{
 for(const p of ['.env','apps/api/.env.production','infra/service.pem','credentials.json'])assert.ok(isSensitivePath(p));
 assert.equal(isSensitivePath('.env.example'),false);
});
const good=`name: QA
on:
  pull_request:
permissions:
  contents: read
jobs:
  qa:
    steps:
      - name: checkout
        uses: actions/checkout@${'a'.repeat(40)}
        with:
          persist-credentials: false
`;
test('read-only pinned QA workflow accepted',()=>assert.deepEqual(checkWorkflow(good),[]));
test('reject write permissions, unpinned action, secret refs and privileged trigger',()=>{
 assert.ok(checkWorkflow(good.replace('contents: read','contents: write')).includes('permissions_not_read_only'));
 assert.ok(checkWorkflow(good.replace('pull_request:','pull_request_target:')).includes('privileged_trigger'));
 assert.ok(checkWorkflow(good.replace('a'.repeat(40),'v6')).includes('action_not_pinned'));
 assert.ok(checkWorkflow(good+'\n      - run: echo ${{ secrets.FAKE }}').includes('secret_reference'));
 assert.ok(checkWorkflow(good.replace('persist-credentials: false','persist-credentials: true')).includes('checkout_credentials'));
 assert.ok(checkWorkflow(good.replace('  qa:','  qa:\n    permissions: write-all')).includes('job_permission_override'));
});

test('local mounted database secret paths must never enter Git',()=>{assert(isSensitivePath('.local-secrets/demo-db-password'));assert(isSensitivePath('infra/.local-secrets/custom'));assert(isSensitivePath('demo-db-password'));assert(!isSensitivePath('db/migrations/001_demo_publications.sql'))});
