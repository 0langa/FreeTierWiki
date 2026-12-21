import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {afterEach,expect,it,vi} from 'vitest';
import {fetchText, largeHeaderDispatcher, MAX_HEADER_BYTES} from '../../scripts/verify/lib/fetch.mjs';

afterEach(()=>vi.unstubAllGlobals());

it('reads pages whose response headers exceed the 16 KiB Node accepts by default', async () => {
  expect(largeHeaderDispatcher()).toBeDefined();
  const server = http.createServer((_request, response) => {
    // Webflow's pricing page sends more header bytes than this; Node's default limit is 16 KiB.
    response.setHeader('x-large', 'a'.repeat(30_000));
    response.setHeader('content-type', 'text/html');
    response.end('<h1>Pricing</h1><p>Free plan includes 2 sites.</p>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    expect(30_000).toBeLessThan(MAX_HEADER_BYTES);
    expect(await fetchText(`http://127.0.0.1:${port}/pricing`)).toMatchObject({ status: 200, text: 'Pricing\nFree plan includes 2 sites.' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

it('marks a bot check behind a server error or a Cloudflare challenge header, and nothing else', async () => {
  const respond = (body: string, init: ResponseInit) => vi.stubGlobal('fetch', async () => new Response(body, init));
  respond('<title>Just a moment...</title><p>Checking your browser</p>', { status: 503 });
  expect(await fetchText('https://example.com/pricing')).toMatchObject({ status: 503, text: '', accessIssue: 'challenge' });
  respond('<title>Service unavailable</title>', { status: 503 });
  expect((await fetchText('https://example.com/pricing')).accessIssue).toBeUndefined();
  respond('', { status: 403, headers: { 'cf-mitigated': 'challenge' } });
  expect(await fetchText('https://example.com/pricing')).toMatchObject({ status: 403, accessIssue: 'challenge' });
  respond('', { status: 403 });
  expect((await fetchText('https://example.com/pricing')).accessIssue).toBeUndefined();
});

it('rejects image and other non-text responses instead of hashing binary bytes as pricing',async()=>{
  for(const contentType of ['image/png','application/pdf','application/octet-stream']){
    vi.stubGlobal('fetch',async()=>new Response('PNG binary bytes with accidental Free plan words'.repeat(30),{headers:{'content-type':contentType}}));
    expect(await fetchText('https://example.com/pricing')).toMatchObject({status:200,text:'',accessIssue:'non-text'});
  }
});

it('retains readable HTML and JSON source text',async()=>{
  for(const contentType of ['text/html; charset=utf-8','application/json']){
    vi.stubGlobal('fetch',async()=>new Response('Free plan includes 5 GB',{headers:{'content-type':contentType}}));
    expect(await fetchText('https://example.com/pricing')).toMatchObject({status:200,text:'Free plan includes 5 GB'});
  }
});

it('asks for English so localized sites do not switch language between scans',async()=>{
  let headers:Headers|undefined;
  vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>{headers=new Headers(init.headers);return new Response('Free plan includes 5 GB',{headers:{'content-type':'text/html'}});});
  await fetchText('https://example.com/pricing');
  expect(headers?.get('accept-language')).toBe('en-US,en;q=0.9');
});
