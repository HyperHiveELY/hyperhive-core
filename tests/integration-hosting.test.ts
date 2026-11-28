import {afterEach,it,expect,vi} from 'vitest';
import {config} from '../packages/core/config.js';
import {hostingBundle} from '../apps/api/hosting.js';
const settings=vi.hoisted(()=>({imageDigest:'ghcr.io/hyperhive/app@sha256:'+'a'.repeat(64),hostedOrigin:'https://hyperhive.example',roots:'0x'+'11'.repeat(20),billing:'0x'+'22'.repeat(20)}));
vi.mock('../packages/core/integration-settings.js',()=>({integrationSettings:async()=>settings}));
vi.mock('../packages/core/secrets.js',()=>({modelSettings:async()=>({scout:'openai/scout',skeptic:'anthropic/skeptic'})}));
const prior={...config};afterEach(()=>Object.assign(config,prior));
it('exports a bootstrappable Phala stack without exporting local secrets',async()=>{Object.assign(config,{CARD_SIGNER_ADDRESS:'0x'+'33'.repeat(20),KMS_KEY_PROVIDER:'demo-kms',LIVE_TRADING_ENABLED:'false'});const b=await hostingBundle(),s=b.compose.services;expect(Object.keys(s)).toEqual(['api','worker','notifications','signer']);expect(s.api.environment.PPQ_API_KEY).toBe('${PPQ_API_KEY:?Set PPQ key}');expect(s.signer.environment.MEASUREMENT_HASH).toBeUndefined();expect(s.signer.environment.CARD_SIGNER_ADDRESS).toBe(config.CARD_SIGNER_ADDRESS);expect(s.signer.environment.KMS_KEY_PROVIDER).toBe('demo-kms');expect(s.signer.environment.LIVE_TRADING_ENABLED).toBe('false');expect(s.api.environment.INTEGRATION_SETTINGS).toContain('https://hyperhive.example');expect(JSON.stringify(b)).not.toContain('PRIVATE_KEY');expect(s.signer.volumes).toEqual(['/var/run/dstack.sock:/var/run/dstack.sock']);expect('volumes' in s.api).toBe(false);});
