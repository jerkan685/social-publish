import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../next.config.mjs';

test('unused server-side image optimization stays disabled',()=>{
  assert.equal(config.images.unoptimized,true);
  assert.equal(config.images.dangerouslyAllowSVG,false);
  assert.deepEqual(config.images.remotePatterns,[]);
  assert.equal(config.poweredByHeader,false);
});
