import {expect,it,vi} from 'vitest';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {resolve,dirname,relative} from 'node:path';
import {parseAst} from 'vite';
import {ExchangeClient} from '@nktkas/hyperliquid';
import {agentClient} from '../packages/core/agent-scope.js';

const allow=new Set(['order','cancel','modify','updateLeverage','scheduleCancel']);
const methods=new Set(Object.getOwnPropertyNames(ExchangeClient.prototype).filter(name=>name!=='constructor'));
const root=resolve('.');

function inspect(source:string,file:string){
  const ast=parseAst(source,{lang:'ts'},file),errors:string[]=[],imports:string[]=[];
  const fail=(message:string)=>errors.push(file+': '+message);
  const isScope=file==='packages/core/agent-scope.ts';
  const visit=(node:any)=>{
    if(!node||typeof node!=='object')return;
    if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type)&&node.source){
      const target=node.source.value;imports.push(target);
      if(target.startsWith('@nktkas/hyperliquid')){
        const allowedImports=target==='@nktkas/hyperliquid/utils'?['formatPrice','formatSize']:target==='@nktkas/hyperliquid'?['InfoClient','HttpTransport','ApiRequestError',...(isScope?['ExchangeClient']:[])]:[];
        if(node.type!=='ImportDeclaration'||!node.specifiers.length)fail('Unrestricted exchange import');
        for(const entry of node.specifiers??[]){
          const name=entry.imported?.name??entry.imported?.value;
          if(entry.type!=='ImportSpecifier'||!allowedImports.includes(name))fail('Unrestricted exchange import '+name);
        }
      }
    }
    if(node.type==='ImportExpression'||node.type==='CallExpression'&&node.callee?.name==='require'){
      const value=node.source??node.arguments[0],target=value?.value;
      if(typeof target!=='string')fail('Dynamic import cannot be inspected');
      else{imports.push(target);if(target.startsWith('@nktkas/hyperliquid'))fail('Dynamic exchange import');}
    }
    if(node.type==='NewExpression'&&(node.callee?.name==='ExchangeClient'||node.callee?.property?.name==='ExchangeClient')&&!isScope)fail('ExchangeClient construction outside scope');
    if(node.type==='MemberExpression'){
      const name=node.computed?node.property?.value:node.property?.name;
      if(typeof name==='string'&&methods.has(name)&&!allow.has(name))fail('Disallowed exchange member '+name);
    }
    if(node.type==='ObjectPattern')for(const prop of node.properties){
      const name=prop.key?.name??prop.key?.value;
      if(methods.has(name)&&!allow.has(name))fail('Disallowed exchange destructuring');
    }
    for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);
  };
  visit(ast);return {errors,imports};
}

it('walks every signer entry and all reachable package imports',()=>{
  const pending=readdirSync(resolve('apps/signer')).filter(f=>f.endsWith('.ts')).map(f=>resolve('apps/signer',f)),seen=new Set<string>(),errors:string[]=[];
  while(pending.length){
    const file=pending.pop()!;if(seen.has(file))continue;seen.add(file);
    const result=inspect(readFileSync(file,'utf8'),relative(root,file));errors.push(...result.errors);
    for(const target of result.imports){
      if(!target.startsWith('.'))continue;
      const imported=resolve(dirname(file),target.replace(/\.js$/,'.ts'));
      if(!imported.startsWith(resolve('packages')+'/')&&!imported.startsWith(resolve('apps/signer')+'/'))continue;
      if(!existsSync(imported)){errors.push('Unresolved signer import '+target);continue;}
      pending.push(imported);
    }
  }
  expect([...seen].some(f=>f.endsWith('/packages/core/agent-scope.ts'))).toBe(true);
  expect([...seen].some(f=>f.endsWith('/packages/core/venue.ts'))).toBe(true);
  expect(errors).toEqual([]);
});

it.each([
  "import {ExchangeClient as E} from '@nktkas/hyperliquid'; new E({});",
  "import * as hl from '@nktkas/hyperliquid'; new hl.ExchangeClient({});",
  "client.withdraw3({});",
  "client['agentSendAsset']({});",
  "const {vaultTransfer: move}=client; move({});",
  "import {withdraw3} from '@nktkas/hyperliquid/api/exchange';",
  "const sdk=await import('@nktkas/hyperliquid');",
])('rejects forbidden operations and alternate imports: %s',source=>{
  expect(inspect(source,'packages/core/sample.ts').errors.length).toBeGreaterThan(0);
});

it('returns a frozen facade with bound methods and no wallet or transport',async()=>{
  const calls=vi.spyOn(ExchangeClient.prototype,'cancel').mockImplementation(async function(this:ExchangeClient){expect(this).toBeInstanceOf(ExchangeClient);return {status:'ok',response:{type:'cancel',data:{statuses:[]}}};});
  const scheduled=vi.spyOn(ExchangeClient.prototype,'scheduleCancel').mockImplementation(async function(this:ExchangeClient){expect(this).toBeInstanceOf(ExchangeClient);return {status:'ok',response:{type:'default'}};});
  try{
    const scope=agentClient({transport:{} as any,wallet:{} as any});
    expect(Object.keys(scope).sort()).toEqual([...allow].sort());expect(Object.isFrozen(scope)).toBe(true);
    expect('wallet' in scope).toBe(false);expect('transport' in scope).toBe(false);expect('withdraw3' in scope).toBe(false);
    const cancel=scope.cancel;await cancel({cancels:[]});expect(calls).toHaveBeenCalledOnce();
    const schedule=scope.scheduleCancel;await schedule({time:Date.now()+60000});await schedule();expect(scheduled).toHaveBeenCalledTimes(2);
  }finally{calls.mockRestore();scheduled.mockRestore();}
});
