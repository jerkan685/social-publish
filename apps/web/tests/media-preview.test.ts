import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePreviewUrl} from '../lib/media-preview.ts';
const id='12345678-1234-4abc-8def-1234567890ab';
const origin='https://socialpublish.example';
test('browser-style blob URL from current origin is preserved for preview',()=>{
 assert.equal(validatePreviewUrl('blob:'+origin+'/'+id,origin),'blob:'+origin+'/'+id);
 const local='http://127.0.0.1:3000';assert.equal(validatePreviewUrl('blob:'+local+'/'+id,local),'blob:'+local+'/'+id);
});
test('rejects executable and external URLs before media src assignment',()=>{
 for(const raw of ['javascript:alert(1)','data:text/html,example','https://outside.example/video.mp4','blob:https://outside.example/'+id,'blob:null/'+id,'blob:'+origin+'/'+id+'#fragment','blob:'+origin+'/'+id+'?query','blob:'+origin+'/%3Cscript%3E',null])assert.equal(validatePreviewUrl(raw,origin),null);
});
test('rejects malformed host or opaque ID rather than reconstructing dangerous URL',()=>{
 for(const host of ['javascript:alert(1)',origin+'/path','https://user:pass@socialpublish.example','null'])assert.equal(validatePreviewUrl('blob:'+origin+'/'+id,host),null);
 for(const tail of ['not-a-uuid',id+'/',id+'%0A',id+'<html>',id+'\n'])assert.equal(validatePreviewUrl('blob:'+origin+'/'+tail,origin),null);
});
