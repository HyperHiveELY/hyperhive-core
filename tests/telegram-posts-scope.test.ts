import {expect,it} from 'vitest';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {resolve,dirname,relative} from 'node:path';
import {parseAst} from 'vite';
const root=resolve('.');
const forbidden=/^(?:order|modify|cancel|updateLeverage|placeOrder|sendTransaction|sendRawTransaction|writeContract|agentClient|getUpdates|setWebhook|deleteWebhook|getWebhookInfo)$/;
function inspect(source:string,file:string){
 const imports:string[]=[],errors:string[]=[];
 const visit=(node:any)=>{
  if(!node||typeof node!=='object')return;
  if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type)&&node.source)imports.push(node.source.value);
  if(node.type==='ImportExpression'||node.type==='CallExpression'&&node.callee?.name==='require'){
   const value=(node.source??node.arguments[0])?.value;
   if(typeof value!=='string')errors.push('Uninspectable import');else imports.push(value);
  }
  if(node.type==='Identifier'&&['ExchangeClient','createWalletClient'].includes(node.name))errors.push('Trading client');
  if(node.type==='CallExpression'){
   const callee=node.callee,name=callee?.type==='Identifier'?callee.name:callee?.computed?callee.property?.value:callee?.property?.name;
   if(typeof name==='string'&&forbidden.test(name))errors.push('Forbidden call: '+name);
  }
  for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);
 };
 visit(parseAst(source,{lang:'ts'},file));return {imports,errors};
}
function graph(entries:string[]){
 const pending=entries.map(f=>resolve(f)),seen=new Map<string,ReturnType<typeof inspect>>();
 while(pending.length){const file=pending.pop()!;if(seen.has(file)||file.endsWith('.json'))continue;
  const result=inspect(readFileSync(file,'utf8'),relative(root,file));seen.set(file,result);
  for(const target of result.imports)if(target.startsWith('.')){
   const imported=resolve(dirname(file),target.replace(/\.js$/,'.ts'));expect(existsSync(imported),target).toBe(true);pending.push(imported);
  }
 }return seen;
}
it('walks the complete outbound import graph and excludes inbound and trading capabilities',()=>{
 const seen=graph(['packages/core/telegram-posts.ts']);expect(seen.size).toBeGreaterThan(5);
 const allowedExternal=new Set(['node:crypto','node:fs/promises','node:path','zod','pg','@electric-sql/pglite','viem']);
 for(const [file,result] of seen){
  expect(relative(root,file)).not.toMatch(/^apps\/(signer|worker)\/|agent-scope|\/venue\.|core\/telegram\.ts/);
  expect(result.errors,file).toEqual([]);
  for(const target of result.imports.filter(t=>!t.startsWith('.')))expect(allowedExternal.has(target),target).toBe(true);
 }
 const source=readFileSync('packages/core/telegram-posts.ts','utf8');expect(source).not.toMatch(/getUpdates|[Ww]ebhook|\/start|telegramCall/);
 expect(source.match(/await fetch\(/g)).toHaveLength(1);expect(source).toContain("'/sendMessage'");
});
it('keeps Telegram posts out of every signer and order-worker import path',()=>{
 const entries=['apps/signer','apps/worker'].flatMap(dir=>readdirSync(dir).filter(f=>f.endsWith('.ts')&&f!=='notifications.ts').map(f=>dir+'/'+f));
 const seen=graph(entries);expect(seen.size).toBeGreaterThan(20);
 for(const file of seen.keys())expect(relative(root,file)).not.toMatch(/telegram-posts/);
});
it.each(["client.order({})","client['modify']({})","getUpdates()","const code=await import(target)","new ExchangeClient({})"])('rejects alternative capability syntax: %s',source=>{expect(inspect(source,'sample.ts').errors.length).toBeGreaterThan(0);});
