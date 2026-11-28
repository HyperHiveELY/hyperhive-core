import {contractRpc} from './chain.js';
import { z } from 'zod';
import {lockConfig} from './hive-lock-config.js';
const wholeTokens=z.coerce.number().int().min(0).max(Math.floor(Number.MAX_SAFE_INTEGER/1000));
const env=z.object({HIVE_WEEKLY_CREDITS:wholeTokens.positive().default(5000),HIVE_WEEKLY_CREDIT_BUDGET:wholeTokens.default(500000),SIGNER_MODE:z.enum(['phala','local']).default('phala'),PORT:z.coerce.number().default(8788),HOST:z.string().default('127.0.0.1'),PUBLIC_ORIGIN:z.string().url().default('http://localhost:5188'),DATABASE_URL:z.string().optional(),PPQ_API_KEY:z.string().optional(),PPQ_SCOUT_MODEL:z.string().default(''),PPQ_SKEPTIC_MODEL:z.string().default(''),PPQ_CALL_CEILING_USD:z.coerce.number().positive().max(1).default(.02),BUILDER_ADDRESS:z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional(),BILLING_CONTRACT:z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional(),ELYSIUM_RPC:z.string().url().default(contractRpc),ROOT_CONTRACT:z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional(),MEASUREMENT_HASH:z.preprocess(v=>v===''?undefined:v,z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional()),DSTACK_SOCKET:z.string().default('/var/run/dstack.sock'),TELEGRAM_BOT_TOKEN:z.string().optional(),TELEGRAM_CHAT_ID:z.string().optional(),LIVE_TRADING_ENABLED:z.enum(['true','false']).default('false'),WALKTHROUGH_ENABLED:z.enum(['true','false']).default('false'),TOKEN_CA:z.string().max(100).regex(/^[A-Za-z0-9]*$/).default(''),EXTRA_ORIGINS:z.string().max(1000).default('').transform(s=>s.split(',').map(o=>o.trim()).filter(Boolean)).pipe(z.array(z.string().url().refine(o=>{const u=new URL(o);return u.protocol==='https:'&&u.origin===o;},'Use https origins without a path'))),CARD_SIGNING_KEY:z.preprocess(v=>v===''?undefined:v,z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional()),CARD_SIGNER_ADDRESS:z.preprocess(v=>v===''?undefined:v,z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional()),KMS_KEY_PROVIDER:z.preprocess(v=>v===''?undefined:v,z.string().max(2000).optional()),TRUSTED_PROXY_HOPS:z.coerce.number().int().min(0).max(5).default(0),NODE_ENV:z.string().default('development')});
export const config=env.extend({
 ...lockConfig,
 CARD_ROOTS_ENABLED:z.enum(['true','false']).default('false'),
 MINIMUM_HYPE_CREW_ID:z.string().uuid().optional(),
 HYPERLIQUID_NETWORK:z.enum(['mainnet','testnet']).default('mainnet'),
 // Enable public scans without a wallet or signup.
 SCAN_ENABLED:z.enum(['true','false']).default('true'),
 // Platform spending cap per UTC day, including conservative reservations.
 SCAN_DAILY_BUDGET_USD:z.coerce.number().nonnegative().default(20),
 // Platform spending cap per UTC day for turning one sentence into a crew draft. 0 turns drafts off.
 CREW_DRAFT_DAILY_BUDGET_USD:z.coerce.number().nonnegative().default(5),
 // Free AI for each owner's first hours of AI use, counted from their first scan. 0 turns it off.
 AI_TRIAL_HOURS:z.coerce.number().int().min(0).max(720).default(24),
}).parse(process.env);
export const isTestnet=config.HYPERLIQUID_NETWORK==='testnet';
if(config.NODE_ENV==='production'&&isTestnet)throw Error('Production requires Hyperliquid mainnet');
