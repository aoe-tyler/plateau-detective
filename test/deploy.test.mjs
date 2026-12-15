import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {readFile} from 'node:fs/promises';
import {settings} from '../src/auth.mjs';
import {using} from './fixture.mjs';

const publicHost='plateau.example.org';
const publicOrigin='https://'+publicHost;
const redirectUri=publicOrigin+'/oauth/callback';
function viaProxy(f,path,headers={},method='GET') {
  return new Promise((resolve,reject)=>{
    const req=request(f.origin+path,{method,headers:{host:publicHost,...headers}},res=>{
      let body='';
      res.setEncoding('utf8');
      res.on('data',chunk=>body+=chunk);
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));
    });
    req.on('error',reject);
    req.end();
  });
}
test('Platform start, engine, PORT, 0.0.0.0 and canonical public redirect stay independent',async()=>{
  const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(pkg.scripts.start,'node src/start.mjs');
  assert.equal(pkg.engines.node,'>=22.13.0');
  assert.equal(settings({}).port,3000);
  assert.equal(settings({}).redirectUri,'http://localhost:3000/oauth/callback');
  const config=settings({PORT:'8188',HEVY_REDIRECT_URI:redirectUri});
  assert.equal(config.host,'0.0.0.0');
  assert.equal(config.port,8188);
  assert.equal(config.redirectUri,redirectUri);
  assert.equal(settings({PORT:'8188'}).redirectUri,'http://localhost:8188/oauth/callback');
  for(const PORT of ['0','-2','8e3','65536','abc','1.1'])assert.throws(()=>settings({PORT}));
  assert.throws(()=>settings({HEVY_REDIRECT_URI:publicOrigin+'/healthz'}));
  assert.throws(()=>settings({HEVY_REDIRECT_URI:publicOrigin+'/privacy'}));
});
test('Privacy notice is public, linked before OAuth, and does not contact upstreams', async t => {
  const f = await using(t, {redirectUri, model: () => assert.fail('privacy must not contact a model')});
  const headers = {'x-forwarded-proto': 'https'};
  const privacy = await viaProxy(f, '/privacy', headers);
  assert.equal(privacy.status, 200);
  assert.match(privacy.headers['content-type'], /^text\/html/);
  assert.equal(privacy.headers['set-cookie'], undefined);
  assert.match(privacy.body, /Privacy \/ AI data/);
  assert.match(privacy.body, /does not persist your training data to disk or a database/);
  assert.match(privacy.body, /synthetic\s+training summary/);
  assert.match(privacy.body, /No connected Hevy\s+training data or account details are sent/);
  assert.match(privacy.body, /Apps and AI plugins/);
  const home = await viaProxy(f, '/', headers);
  assert.match(home.body, /<footer[^>]*>[\s\S]*?<a href="\/privacy">Privacy \/ AI data<\/a>[\s\S]*?<\/footer>/);
  assert.match(home.body, /<dialog id="connection"[\s\S]*?<a href="\/privacy">Privacy \/ AI data<\/a>[\s\S]*?<\/dialog>/);
  assert.equal(f.log.grants.length + f.log.reads.length + f.log.models.length, 0);
});
test('GET and HEAD healthz accept platform probe hosts without cookies, OAuth, reads or model calls',async t=>{
  const f=await using(t,{redirectUri,model:()=>{throw Error()}});
  for(const method of ['GET','HEAD']){
    const r=await viaProxy(f,'/healthz',{host:'healthcheck.railway.app'},method);
    assert.equal(r.status,200);
    assert.equal(r.headers['set-cookie'],undefined);
    assert.equal(r.body,method==='GET'?'{"ok":true}':'');
  }
  assert.equal(f.log.grants.length+f.log.reads.length+f.log.models.length,0);
});
test('Public proxy uses only configured HTTPS origin, Secure Lax cookies and safe redirects',async t=>{
  const f=await using(t,{redirectUri});
  const headers={'x-forwarded-proto':'https','x-forwarded-host':'irrelevant.example'};
  const start=await viaProxy(f,'/auth/login',headers);
  assert.equal(start.status,303);
  const login=new URL(start.headers.location);
  assert.equal(login.searchParams.get('redirect_uri'),redirectUri);
  const cookie=start.headers['set-cookie'][0];
  assert.match(cookie,/^__Host-pd=.*HttpOnly; SameSite=Lax; Path=\/;.*Secure/);
  const callback='/oauth/callback?code=test-code&state='+login.searchParams.get('state');
  const end=await viaProxy(f,callback,{...headers,cookie:cookie.split(';')[0]});
  assert.equal(end.headers.location,publicOrigin+'/?mode=live');
  assert.match(end.headers['set-cookie'][0],/^__Host-pd=.*HttpOnly; SameSite=Lax; Path=\/;.*Secure/);
  assert.equal((await viaProxy(f,'/',{...headers,host:'unlisted.example'})).status,400);
  const insecure=await viaProxy(f,'/?mode=demo',{'x-forwarded-proto':'http','x-forwarded-host':'irrelevant.example'});
  assert.equal(insecure.status,308);
  assert.equal(insecure.headers.location,publicOrigin+'/?mode=demo');
  assert.equal(insecure.headers['set-cookie'],undefined);
  assert.equal((await viaProxy(f,'/api/routines',{'x-forwarded-proto':'http'},'POST')).status,400);
  assert.equal((await viaProxy(f,'/',{'x-forwarded-proto':'https,http'})).status,400);
  assert.equal(f.log.writes.length,0);
});
test('Forwarded headers cannot change the localhost callback, cookie or request ID',async t=>{
  const f=await using(t);
  const r=await viaProxy(f,'/auth/login',{host:new URL(f.origin).host,'x-forwarded-proto':'https','x-forwarded-host':publicHost,'x-request-id':'untrusted'});
  assert.equal(new URL(r.headers.location).searchParams.get('redirect_uri'),f.redirectUri);
  assert.doesNotMatch(r.headers['set-cookie'][0],/Secure/);
  assert.match(r.headers['x-request-id']??'',/^[a-f0-9-]{36}$/);
});
