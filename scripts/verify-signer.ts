import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual,parseArgs} from 'node:util';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {Hex} from 'viem';
import {config} from '../packages/core/config.js';
import {verifySignerAttestation,checkActiveMeasurement,type SignerIdentity} from '../packages/core/attestation.js';
import {renderSignerCompose} from './render-signer.js';

export interface Check {check:string;status:'PASS'|'FAIL';detail:string}
const secrets=new Set(['DATABASE_URL','PPQ_API_KEY','TELEGRAM_BOT_TOKEN','X402_FACILITATOR_TOKEN']);

/** Accept the renderer's unambiguous JSON subset of YAML and fail on other syntax. */
export async function verifySignerCompose(raw:string,identity:SignerIdentity,root:Hex){
  const manifest=JSON.parse(raw);
  if(createHash('sha256').update(raw).digest('hex')!==identity.composeHash.replace(/^0x/,''))throw Error('app-compose.json bytes differ from the quoted compose hash');
  if(manifest.runner!=='docker-compose'||manifest.kms_enabled!==true||manifest.key_provider!=='kms'||manifest.local_key_provider_enabled===true)throw Error('Compose must use the dstack KMS');
  if(manifest.bash_script||manifest.pre_launch_script)throw Error('Launch scripts require separate review and are not accepted');
  if(!Array.isArray(manifest.allowed_envs)||manifest.allowed_envs.some((k:unknown)=>typeof k!=='string'||!secrets.has(k)))throw Error('Only encrypted secret names may appear in allowed_envs');
  if(typeof manifest.docker_compose_file!=='string')throw Error('Docker compose is missing');
  let compose;
  try{compose=JSON.parse(manifest.docker_compose_file);}catch{throw Error('Use the JSON-formatted YAML from render:signer; other YAML syntax is not accepted');}
  if(!compose.services?.signer||Object.keys(compose).some(k=>k!=='services'))throw Error('Unexpected compose structure');
  for(const [name,service] of Object.entries(compose.services) as [string,any][]){
    const usedSecrets=new Set<string>();
    if(typeof service.image!=='string'||!/^[\w./:-]+@sha256:[a-f0-9]{64}$/.test(service.image))throw Error('Every image must be pinned by @sha256 digest');
    if(service.build||service.env_file||service.extends||service.use_api_socket)throw Error('Unmeasured service inputs are not accepted');
    const scan=(value:unknown,path:string[])=>{
      if(typeof value==='string'&&value.includes('$')){
        const key=path.at(-1)!,match=/^\$\{([A-Z_]+)(?::\?[^$}]*)?(?::-)?\}$/.exec(value);
        if(path.length!==2||path[0]!=='environment'||!match||match[1]!==key||!secrets.has(key)||!manifest.allowed_envs.includes(key))throw Error('Environment injection outside encrypted secrets');
        usedSecrets.add(key);
      }else if(value&&typeof value==='object')for(const [key,child] of Object.entries(value))scan(child,[...path,key]);
    };
    scan(service,[]);
    if(!service.environment||Array.isArray(service.environment))throw Error('Explicit environment mappings are required');
    for(const [key,value] of Object.entries(service.environment))if(value===null||value===undefined||secrets.has(key)&&!usedSecrets.has(key))throw Error('Secrets must use the encrypted environment channel');
    if(name==='signer'){
      const e=service.environment;
      if(e.ROOT_CONTRACT?.toLowerCase()!==root.toLowerCase())throw Error('Signer root contract differs from verifier config');
      if(e.KMS_KEY_PROVIDER!==identity.keyProviderInfo)throw Error('Key provider differs from the measured setting');
      if(identity.imageDigest!==null&&service.image!==identity.imageDigest)throw Error('Image metadata differs from the compose');
      const expected=await renderSignerCompose({imageDigest:service.image,rootContract:e.ROOT_CONTRACT,cardSignerAddress:e.CARD_SIGNER_ADDRESS,keyProviderInfo:e.KMS_KEY_PROVIDER,publicOrigin:e.PUBLIC_ORIGIN,rpcUrl:e.ELYSIUM_RPC,liveTradingEnabled:e.LIVE_TRADING_ENABLED,integrationSettings:e.INTEGRATION_SETTINGS,builderAddress:e.BUILDER_ADDRESS});
      if(!isDeepStrictEqual(service,expected.services.signer))throw Error('Signer service differs from the reviewed release template');
    }
  }
  // Also reject host interpolation in manifest settings, not just inside the compose.
  for(const [key,value] of Object.entries(manifest))if(key!=='docker_compose_file'&&JSON.stringify(value).includes('$'))throw Error('Environment injection in app-compose settings');
  return {imageDigest:compose.services.signer.image,keyProviderInfo:identity.keyProviderInfo};
}

export async function verifySigner(identity:SignerIdentity,appCompose:string,options:{root:Hex;rpcUrl:string;expectedMeasurement?:Hex}){
  const checks:Check[]=[];
  const run=async(check:string,fn:()=>Promise<string>)=>{try{checks.push({check,status:'PASS',detail:await fn()});}catch(e){checks.push({check,status:'FAIL',detail:e instanceof Error?e.message:'Verification failed'});}};
  await run('TDX quote, freshness and RTMR replay',async()=>{await verifySignerAttestation(identity);return identity.measurement;});
  await run('Measured compose, images and settings',async()=>{const c=await verifySignerCompose(appCompose,identity,options.root);return c.imageDigest;});
  await run('Expected measurement',async()=>{if(!options.expectedMeasurement)return 'No separate pin supplied; active registry approval is required below';if(options.expectedMeasurement!==identity.measurement)throw Error('Measurement differs from verifier config');return options.expectedMeasurement;});
  await run('Active measurement and poster',async()=>{const chain=await checkActiveMeasurement(options.rpcUrl,options.root,identity.measurement,identity.slipSigner);return `Registry ${chain.registry}, block ${chain.blockNumber}`;});
  return {ok:checks.every(c=>c.status==='PASS'),keyProviderInfo:identity.keyProviderInfo,checks};
}
async function main(){
  const json=process.argv.slice(2).includes('--json');
  try{
    const {values}=parseArgs({options:{url:{type:'string'},file:{type:'string'},compose:{type:'string'},json:{type:'boolean',default:false}}});
    if(!values.compose||Boolean(values.file)===Boolean(values.url))throw Error('Supply --compose app-compose.json and exactly one of --url HTTPS_ORIGIN or --file identity.json');
    let identity:SignerIdentity;
    if(values.file)identity=JSON.parse(await readFile(values.file,'utf8'));
    else{
      const url=new URL('/api/signer/identity',values.url);if(url.protocol!=='https:')throw Error('Use an HTTPS API origin');
      const response=await fetch(url,{signal:AbortSignal.timeout(30000),redirect:'error'});
      if(!response.ok)throw Error(`Identity endpoint returned ${response.status}`);
      identity=await response.json() as SignerIdentity;
    }
    const result=await verifySigner(identity,await readFile(values.compose,'utf8'),{root:(config.ROOT_CONTRACT??'0x705d93541aaf4719d792540ebb92aaf75c4d7275') as Hex,rpcUrl:config.ELYSIUM_RPC,expectedMeasurement:config.MEASUREMENT_HASH as Hex|undefined});
    if(json)console.log(JSON.stringify(result,null,2));
    else{console.table(result.checks);console.log('Key provider (authenticated only if all checks pass):',JSON.stringify(result.keyProviderInfo));}
    if(!result.ok)process.exitCode=1;
  }catch{
    const result={ok:false,checks:[{check:'Input or evidence retrieval',status:'FAIL',detail:'Supply readable identity evidence and app-compose.json; check endpoint access and CLI arguments.'}]};
    if(json)console.log(JSON.stringify(result,null,2));else console.table(result.checks);
    process.exitCode=1;
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)void main();
