import {it,expect,vi} from 'vitest';
import {config} from '../packages/core/config.js';
import {Database} from '../packages/core/db.js';
import {createServer} from '../apps/api/server.js';
import {wallet} from './fixtures.js';
it('accepts only https origins without a path for EXTRA_ORIGINS',async()=>{
 vi.resetModules();process.env.EXTRA_ORIGINS='https://hyperhive.tech, https://www.hyperhive.tech';
 const {config}=await import('../packages/core/config.js');
 expect(config.EXTRA_ORIGINS).toEqual(['https://hyperhive.tech','https://www.hyperhive.tech']);
 vi.resetModules();process.env.EXTRA_ORIGINS='http://hyperhive.tech';
 await expect(import('../packages/core/config.js')).rejects.toThrow();
 vi.resetModules();process.env.EXTRA_ORIGINS='https://hyperhive.tech/path';
 await expect(import('../packages/core/config.js')).rejects.toThrow();
 delete process.env.EXTRA_ORIGINS;vi.resetModules();
});
it('signs visitors in for the site they are on and keeps each message to that site',async()=>{
 const site='https://hyperhive.tech',saved=config.EXTRA_ORIGINS;Object.assign(config,{EXTRA_ORIGINS:[site]});
 const db=await new Database('memory').init(),app=await createServer(db);
 const challenge=async(origin:string)=>{const {message}=(await app.inject({method:'POST',url:'/api/auth/challenge',headers:{origin},payload:{address:wallet.address}})).json();return {message:message as string,signature:await wallet.signMessage({message})};};
 const verify=(origin:string,payload:{message:string;signature:string})=>app.inject({method:'POST',url:'/api/auth/verify',headers:{origin},payload});
 try{
  const custom=await challenge(site),primary=await challenge(config.PUBLIC_ORIGIN);
  expect(custom.message.startsWith('hyperhive.tech wants you to sign in')).toBe(true);expect(custom.message).toContain('\nURI: https://hyperhive.tech\n');
  expect(primary.message.startsWith(new URL(config.PUBLIC_ORIGIN).host+' wants you to sign in')).toBe(true);
  // A message signed for one site never opens a session on another, and the refusal leaves its challenge unused.
  expect((await verify(config.PUBLIC_ORIGIN,custom)).statusCode).toBe(400);expect((await verify(site,primary)).statusCode).toBe(400);
  const signedIn=await verify(site,custom);expect(signedIn.statusCode).toBe(200);expect(String(signedIn.headers['set-cookie'])).toContain('Secure');
  expect((await verify(config.PUBLIC_ORIGIN,primary)).statusCode).toBe(200);
 }finally{Object.assign(config,{EXTRA_ORIGINS:saved});await app.close();await db.close();}
});
