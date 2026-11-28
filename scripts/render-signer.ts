import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {z} from 'zod';
import {config} from '../packages/core/config.js';

export const signerReleaseSchema=z.strictObject({
  imageDigest:z.string().regex(/^[\w./:-]+@sha256:[a-f0-9]{64}$/),
  rootContract:z.string().regex(/^0x[\da-fA-F]{40}$/).default(config.ROOT_CONTRACT??'0x705d93541aaf4719d792540ebb92aaf75c4d7275'),
  cardSignerAddress:z.string().regex(/^0x[\da-fA-F]{40}$/),
  keyProviderInfo:z.string().trim().min(1).max(2000),
  publicOrigin:z.string().url().refine(v=>new URL(v).protocol==='https:'&&new URL(v).origin===v,'Use an HTTPS origin'),
  rpcUrl:z.string().url().refine(v=>new URL(v).protocol==='https:'&&!new URL(v).username&&!new URL(v).password,'Use a public HTTPS RPC').default(config.ELYSIUM_RPC),
  liveTradingEnabled:z.enum(['true','false']),
  builderAddress:z.string().regex(/^0x[\da-fA-F]{40}$/).optional(),
  integrationSettings:z.string().default('{}').refine(v=>{try{return typeof JSON.parse(v)==='object'&&JSON.parse(v)!==null;}catch{return false;}},'Use public integration settings JSON'),
});
export type SignerRelease=z.infer<typeof signerReleaseSchema>;
export type SignerCompose={services:{signer:{image:string;environment:Record<string,string>;volumes:string[];[key:string]:unknown}}};

/** JSON is valid YAML; substitutions are typed values, never raw YAML fragments. */
export async function renderSignerCompose(input:unknown):Promise<SignerCompose>{
  const values=signerReleaseSchema.parse(input);
  if(Object.values(values).some(v=>/\$|\{\{/.test(v)))throw Error('Release settings must be literal values without environment interpolation');
  const template=await readFile(new URL('../deploy/compose.signer.yaml',import.meta.url),'utf8');
  const compose=JSON.parse(template,(_key,value)=>{
    if(typeof value!=='string')return value;
    const match=/^\{\{(\w+)\}\}$/.exec(value);
    if(!match)return value;
    if(!(match[1] in values))throw Error('Unknown signer template field');
    return values[match[1] as keyof SignerRelease];
  }) as SignerCompose;
  if(values.builderAddress)compose.services.signer.environment.BUILDER_ADDRESS=values.builderAddress;
  return compose;
}

async function main(){
  const {values}=parseArgs({options:{config:{type:'string'},out:{type:'string',default:'deploy/release/compose.signer.yaml'}}});
  if(!values.config)throw Error('Usage: npm run render:signer -- --config release-settings.json [--out compose.signer.yaml]');
  const compose=await renderSignerCompose(JSON.parse(await readFile(values.config,'utf8')));
  const destination=resolve(values.out);await mkdir(dirname(destination),{recursive:true});
  await writeFile(destination,JSON.stringify(compose,null,2)+'\n');
  console.log('Rendered signer compose. Upload only DATABASE_URL through the encrypted secrets channel.');
  console.log('A settings change requires a new measured release and on-chain approval.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Signer compose rendering failed. Check the public release settings and output destination.');process.exitCode=1;});
