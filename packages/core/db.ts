import { Pool, type PoolClient } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { mkdir } from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
export interface Sql {query<T=Record<string,unknown>>(sql:string,args?:unknown[]):Promise<{rows:T[]}>}
export class Database implements Sql {
  private pool?:Pool; private embedded?:PGlite; private queue=Promise.resolve();
  /** Select the PostgreSQL connection or embedded store. Call init before querying. */
  constructor(readonly url=process.env.DATABASE_URL) {if(url&&url!=='memory')this.pool=new Pool({connectionString:url,max:10});}
  /** Open the selected storage engine and apply the idempotent application schema. */
  async init(){if(!this.pool){if(this.url==='memory')this.embedded=new PGlite();else{await mkdir('.data',{recursive:true});this.embedded=new PGlite('.data/hyperhive');}} await this.query(schema);return this;}
  /** Execute parameterized SQL against the selected engine and return rows. */
  async query<T=Record<string,unknown>>(sql:string,args:unknown[]=[]):Promise<{rows:T[]}>{
    if(this.pool){const result=await this.pool.query(sql,args);return {rows:result.rows as T[]};}
    if(!this.embedded)throw Error('Database not initialized');
    if(!args.length && sql.includes('CREATE TABLE')){await this.embedded.exec(sql);return {rows:[]};}
    return this.embedded.query<T>(sql,args);
  }
  /** Execute work atomically, rolling back on errors and serializing embedded transactions. */
  async transaction<T>(fn:(db:Sql)=>Promise<T>):Promise<T>{
    if(this.pool){const c=await this.pool.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
    let release!:()=>void;const previous=this.queue;this.queue=new Promise<void>(r=>release=r);await previous;
    try{return await this.embedded!.transaction(tx=>fn(tx as Sql));}finally{release();}
  }
  /** Acquire a PostgreSQL session advisory lock. Release the returned handle when finished. */
  async lock(name:string):Promise<(()=>Promise<void>)|null>{
    if(!this.pool)throw Error('Persistent workers require Postgres DATABASE_URL');
    const c:PoolClient=await this.pool.connect();
    try{
      const r=await c.query('SELECT pg_try_advisory_lock(hashtext($1)) ok',[name]);
      if(!r.rows[0].ok){c.release();return null;}
    }catch(error){c.release(true);throw error;}
    return async()=>{
      try{await c.query('SELECT pg_advisory_unlock(hashtext($1))',[name]);}
      catch(error){c.release(true);throw error;}
      c.release();
    };
  }
  /** Release PostgreSQL connections and close the embedded store if one was opened. */
  async close(){await this.pool?.end();await this.embedded?.close();}
}
const schema=`
CREATE TABLE IF NOT EXISTS scan_daily_spend(day text PRIMARY KEY,committed_usd numeric NOT NULL DEFAULT 0 CHECK(committed_usd>=0),blocked boolean NOT NULL DEFAULT false);
CREATE TABLE IF NOT EXISTS scan_usage(id text PRIMARY KEY,day text NOT NULL REFERENCES scan_daily_spend(day),model text NOT NULL,reserved_usd numeric NOT NULL CHECK(reserved_usd>=0),actual_usd numeric,status text NOT NULL DEFAULT 'reserved',created_at double precision NOT NULL,finished_at double precision);
CREATE TABLE IF NOT EXISTS ai_billing_exemptions(owner text PRIMARY KEY,enabled boolean NOT NULL DEFAULT false,updated_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS token_accounts(owner text PRIMARY KEY,available bigint NOT NULL DEFAULT 0 CHECK(available>=0),reserved bigint NOT NULL DEFAULT 0 CHECK(reserved>=0));
CREATE TABLE IF NOT EXISTS hive_drop_weeks(week text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS hive_drop_claims(owner text NOT NULL,week text NOT NULL REFERENCES hive_drop_weeks(week),units bigint NOT NULL CHECK(units>0),created_at double precision NOT NULL,PRIMARY KEY(owner,week));
CREATE INDEX IF NOT EXISTS hive_drop_claims_week ON hive_drop_claims(week);
CREATE TABLE IF NOT EXISTS token_invoices(id text PRIMARY KEY,owner text NOT NULL,amount text NOT NULL,pay_to text NOT NULL,units bigint NOT NULL CHECK(units>0),nonce double precision NOT NULL,status text NOT NULL DEFAULT 'OPEN',tx text UNIQUE,created_at double precision NOT NULL,expires_at double precision NOT NULL);
ALTER TABLE token_invoices ADD COLUMN IF NOT EXISTS network text NOT NULL DEFAULT 'hypercore';
CREATE INDEX IF NOT EXISTS token_invoices_owner ON token_invoices(owner,created_at);
CREATE TABLE IF NOT EXISTS token_usage(id text PRIMARY KEY,owner text NOT NULL,crew_id text NOT NULL,model text NOT NULL,reserved bigint NOT NULL,charged bigint NOT NULL DEFAULT 0,markup_bps integer NOT NULL,status text NOT NULL DEFAULT 'RESERVED',cost_usd numeric,cost_basis text,created_at double precision NOT NULL,finished_at double precision);
ALTER TABLE token_usage ADD COLUMN IF NOT EXISTS billing_exempt boolean NOT NULL DEFAULT false;
ALTER TABLE token_usage ADD COLUMN IF NOT EXISTS cost_ceiling_usd numeric;
ALTER TABLE token_usage ADD COLUMN IF NOT EXISTS free_trial boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS token_usage_owner ON token_usage(owner,created_at);
CREATE TABLE IF NOT EXISTS ai_metering_alerts(id text PRIMARY KEY,reason text NOT NULL,created_at double precision NOT NULL,resolved_at double precision);
CREATE TABLE IF NOT EXISTS crews(id text PRIMARY KEY,owner text NOT NULL,account text UNIQUE NOT NULL,policy jsonb NOT NULL,signature text NOT NULL,paused boolean NOT NULL DEFAULT true,created_at double precision NOT NULL,paid_until double precision NOT NULL DEFAULT 0,broken_since double precision);
ALTER TABLE crews ADD COLUMN IF NOT EXISTS start_amount double precision;
CREATE TABLE IF NOT EXISTS paper_accounts(crew_id text PRIMARY KEY REFERENCES crews(id),body jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS paper_events(id bigserial PRIMARY KEY,crew_id text NOT NULL REFERENCES crews(id),kind text NOT NULL,body jsonb NOT NULL,created_at double precision NOT NULL);
CREATE INDEX IF NOT EXISTS paper_events_crew ON paper_events(crew_id,created_at);
ALTER TABLE crews ADD COLUMN IF NOT EXISTS entry_strategy jsonb;
ALTER TABLE crews ADD COLUMN IF NOT EXISTS automatic_entries_held_at double precision;
CREATE TABLE IF NOT EXISTS crew_models(crew_id text PRIMARY KEY REFERENCES crews(id),scout text NOT NULL,skeptic text NOT NULL,revision integer NOT NULL DEFAULT 1,updated_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS crew_key_seals(crew_id text PRIMARY KEY REFERENCES crews(id),owner text NOT NULL,sealed jsonb NOT NULL,created_at double precision NOT NULL,updated_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS identities(crew_id text PRIMARY KEY REFERENCES crews(id),agent text NOT NULL,signer text NOT NULL,quote jsonb NOT NULL,generation integer NOT NULL,measurement text NOT NULL,updated_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS signer_identities(signer text PRIMARY KEY,body jsonb NOT NULL,issued_at double precision NOT NULL);
CREATE INDEX IF NOT EXISTS signer_identities_latest ON signer_identities(issued_at DESC);
CREATE TABLE IF NOT EXISTS auth_nonces(nonce text PRIMARY KEY,owner text NOT NULL,expires_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token text PRIMARY KEY,owner text NOT NULL,expires_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS auto_exit_events(owner text NOT NULL,oid bigint NOT NULL,coin text NOT NULL,created_at double precision NOT NULL,PRIMARY KEY(owner,oid));
CREATE INDEX IF NOT EXISTS auto_exit_events_owner_time ON auto_exit_events(owner,created_at);
CREATE TABLE IF NOT EXISTS controls(nonce text PRIMARY KEY,crew_id text NOT NULL,action text NOT NULL,signature text NOT NULL,created_at double precision NOT NULL,handled boolean NOT NULL DEFAULT false);
ALTER TABLE controls ADD COLUMN IF NOT EXISTS policy_hash text NOT NULL DEFAULT '';
ALTER TABLE controls ADD COLUMN IF NOT EXISTS issued_at double precision NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS cards(id text PRIMARY KEY,crew_id text NOT NULL REFERENCES crews(id),body jsonb NOT NULL,lens text NOT NULL,evidence jsonb NOT NULL,verdict jsonb NOT NULL,status text NOT NULL,reason text,created_at double precision NOT NULL,updated_at double precision NOT NULL);
ALTER TABLE cards ADD COLUMN IF NOT EXISTS attestation jsonb;
CREATE TABLE IF NOT EXISTS owner_trade_nonces(nonce text PRIMARY KEY,crew_id text NOT NULL REFERENCES crews(id),card_id text NOT NULL UNIQUE,created_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS record_summaries(crew_id text PRIMARY KEY REFERENCES crews(id),body jsonb NOT NULL,updated_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS slips(digest text PRIMARY KEY,crew_id text NOT NULL REFERENCES crews(id),seq integer NOT NULL,previous text NOT NULL,body jsonb NOT NULL,signature text NOT NULL,signer text NOT NULL,cloid text UNIQUE NOT NULL,ack jsonb,created_at double precision NOT NULL,UNIQUE(crew_id,seq));
CREATE TABLE IF NOT EXISTS positions(crew_id text NOT NULL,market text NOT NULL,body jsonb NOT NULL,PRIMARY KEY(crew_id,market));
CREATE TABLE IF NOT EXISTS fills(crew_id text NOT NULL,tid text NOT NULL,body jsonb NOT NULL,status text NOT NULL,digest text,created_at double precision NOT NULL,PRIMARY KEY(crew_id,tid));
CREATE TABLE IF NOT EXISTS budgets(id text PRIMARY KEY,crew_id text NOT NULL,day text NOT NULL,reserved numeric NOT NULL,actual numeric,created_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS scout_runs(crew_id text NOT NULL,lens text NOT NULL,market text NOT NULL,next_at double precision NOT NULL,PRIMARY KEY(crew_id,lens,market));
CREATE TABLE IF NOT EXISTS events(id bigserial PRIMARY KEY,crew_id text,kind text NOT NULL,message text NOT NULL,created_at double precision NOT NULL);
ALTER TABLE events ADD COLUMN IF NOT EXISTS data jsonb;
CREATE INDEX IF NOT EXISTS events_crew_id ON events(crew_id,id);
CREATE TABLE IF NOT EXISTS crew_telegram_posts(crew_id text PRIMARY KEY REFERENCES crews(id),chat_id text NOT NULL,enabled boolean NOT NULL DEFAULT false,kinds jsonb NOT NULL,cursor bigint NOT NULL DEFAULT 0,summary_day text NOT NULL,enabled_at double precision NOT NULL,updated_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS telegram_post_outbox(id text PRIMARY KEY,crew_id text NOT NULL REFERENCES crews(id),chat_id text NOT NULL,kind text NOT NULL,message text NOT NULL,status text NOT NULL DEFAULT 'PENDING',attempts integer NOT NULL DEFAULT 0,next_at double precision NOT NULL DEFAULT 0,last_error text,sent_at double precision,created_at double precision NOT NULL);
CREATE INDEX IF NOT EXISTS telegram_post_pending ON telegram_post_outbox(status,next_at);
CREATE INDEX IF NOT EXISTS telegram_post_crew ON telegram_post_outbox(crew_id,created_at);
CREATE TABLE IF NOT EXISTS telegram_post_chats(chat_id text PRIMARY KEY,next_at double precision NOT NULL DEFAULT 0);
ALTER TABLE events ADD COLUMN IF NOT EXISTS owner text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS watch_data jsonb;
CREATE INDEX IF NOT EXISTS events_owner_time ON events(owner,created_at);
CREATE TABLE IF NOT EXISTS liquidation_watch(owner text PRIMARY KEY,enabled boolean NOT NULL DEFAULT false,line integer NOT NULL DEFAULT 15 CHECK(line IN (10,15,25)),step integer NOT NULL DEFAULT 25 CHECK(step IN (25,50,100)),markets jsonb NOT NULL DEFAULT '"all"',agent text,expires_at double precision,sealed_key text,last_check_at double precision,positions_watched integer NOT NULL DEFAULT 0,actions_taken integer NOT NULL DEFAULT 0,account_mode text,last_error text);
CREATE TABLE IF NOT EXISTS watch_attempts(owner text NOT NULL REFERENCES liquidation_watch(owner),coin text NOT NULL,attempted_at double precision NOT NULL,cloid text NOT NULL,PRIMARY KEY(owner,coin));
CREATE TABLE IF NOT EXISTS heartbeats(role text PRIMARY KEY,updated_at double precision NOT NULL,details jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS payments(tx text PRIMARY KEY,crew_id text NOT NULL,months integer NOT NULL,created_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS roots(hour bigint PRIMARY KEY,root text NOT NULL,count integer NOT NULL,tx text,status text NOT NULL DEFAULT 'PENDING');
CREATE TABLE IF NOT EXISTS decision_archive_state(id integer PRIMARY KEY CHECK(id=1),closed_hour bigint NOT NULL DEFAULT 0);
INSERT INTO decision_archive_state(id) VALUES(1) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS decision_log(crew_id text NOT NULL REFERENCES crews(id),seq integer NOT NULL CHECK(seq>0),revision integer NOT NULL CHECK(revision>0),decision_id text NOT NULL,card_id text NOT NULL,outcome text NOT NULL CHECK(outcome IN ('PROPOSED','PASSED','KILLED','REJECTED_BY_SIZER','EXECUTED')),body jsonb NOT NULL,leaf text NOT NULL UNIQUE,created_at double precision NOT NULL,PRIMARY KEY(crew_id,seq,revision),UNIQUE(crew_id,decision_id,outcome));
CREATE INDEX IF NOT EXISTS decision_log_card ON decision_log(card_id);
CREATE INDEX IF NOT EXISTS decision_log_hour ON decision_log(created_at);
CREATE TABLE IF NOT EXISTS card_roots(hour bigint PRIMARY KEY,root text NOT NULL,count integer NOT NULL,tx text,status text NOT NULL DEFAULT 'PENDING');
CREATE TABLE IF NOT EXISTS telegram_links(owner text PRIMARY KEY,chat_id text,chat_label text,linked_at double precision NOT NULL DEFAULT 0,preferences jsonb NOT NULL DEFAULT '{"fills":true,"brackets":true,"standDown":true,"broken":true,"expiry":true}');
CREATE TABLE IF NOT EXISTS telegram_pairings(digest text PRIMARY KEY,owner text NOT NULL,expires_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS integration_cursors(name text PRIMARY KEY,value text NOT NULL);
CREATE TABLE IF NOT EXISTS notification_outbox(id text PRIMARY KEY,owner text NOT NULL,category text NOT NULL,message text NOT NULL,status text NOT NULL DEFAULT 'PENDING',attempts integer NOT NULL DEFAULT 0,next_at double precision NOT NULL DEFAULT 0,last_error text,sent_at double precision,created_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS access_acceptances(owner text PRIMARY KEY,version text NOT NULL,country text NOT NULL,accepted_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS access_terms_history(owner text NOT NULL,version text NOT NULL,terms_text text NOT NULL,terms_url text,accepted_at double precision NOT NULL,PRIMARY KEY(owner,version));
CREATE TABLE IF NOT EXISTS benefit_assignments(owner text PRIMARY KEY,crew_id text UNIQUE NOT NULL REFERENCES crews(id),updated_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS paid_entitlements(key text PRIMARY KEY,owner text NOT NULL,plan text NOT NULL,expires_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS verification_payments(payment_hash text PRIMARY KEY,crew_id text NOT NULL,payment_payload jsonb NOT NULL,status text NOT NULL DEFAULT 'OPEN',tx text UNIQUE,created_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS x402_invoices(id text PRIMARY KEY,owner text NOT NULL,crew_id text NOT NULL,plan text NOT NULL,amount text NOT NULL,pay_to text NOT NULL,status text NOT NULL DEFAULT 'OPEN',requirements jsonb,payment_payload jsonb,tx text UNIQUE,created_at double precision NOT NULL,expires_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS metric_state(crew_id text PRIMARY KEY,funding_through double precision NOT NULL,updated_at double precision NOT NULL);
CREATE TABLE IF NOT EXISTS execution_steps(card_id text NOT NULL,step text NOT NULL,started_at double precision NOT NULL,finished_at double precision NOT NULL,PRIMARY KEY(card_id,step));
CREATE TABLE IF NOT EXISTS funding(crew_id text NOT NULL,event_hash text NOT NULL,body jsonb NOT NULL,created_at double precision NOT NULL,PRIMARY KEY(crew_id,event_hash));
CREATE TABLE IF NOT EXISTS account_history(crew_id text NOT NULL,time double precision NOT NULL,equity numeric NOT NULL,cumulative_pnl numeric NOT NULL,PRIMARY KEY(crew_id,time));
CREATE INDEX IF NOT EXISTS cards_status ON cards(status,created_at);
CREATE INDEX IF NOT EXISTS slips_crew ON slips(crew_id,created_at);
CREATE INDEX IF NOT EXISTS fills_crew_time ON fills(crew_id,created_at);
CREATE INDEX IF NOT EXISTS budgets_day ON budgets(crew_id,day);
`;
/** Atomically reserve public scan spending across processes without touching crew balances. */
export async function reserveScanCall(db:Database,model:string,ceiling:number,cap:number,pool=''){
 if(!Number.isFinite(ceiling)||ceiling<0||!Number.isFinite(cap)||cap<=0)throw Error('Scan budget unavailable');
 // A named pool keeps its own daily total in the same tables, e.g. 'draft:2026-01-31'.
 const day=(pool?pool+':':'')+new Date().toISOString().slice(0,10),id=randomUUID();
 return db.transaction(async tx=>{
  await tx.query('INSERT INTO scan_daily_spend(day) VALUES($1) ON CONFLICT(day) DO NOTHING',[day]);
  const held=await tx.query('UPDATE scan_daily_spend SET committed_usd=committed_usd+$2 WHERE day=$1 AND NOT blocked AND committed_usd<$3 AND committed_usd+$2<=$3 RETURNING day',[day,ceiling,cap]);
  if(!held.rows.length)throw Error('Scan budget unavailable');
  await tx.query('INSERT INTO scan_usage(id,day,model,reserved_usd,created_at) VALUES($1,$2,$3,$4,$5)',[id,day,model,ceiling,Date.now()]);
  return id;
 });
}
/** Keep conservative reservations after failure or restart; record usage and stop on overruns. */
export async function settleScanCall(db:Database,id:string,cost:number|null,status:string){
 if(cost!==null&&(!Number.isFinite(cost)||cost<0))throw Error('Invalid scan cost');
 const overrun=await db.transaction(async tx=>{
  const result=await tx.query<{day:string;reserved_usd:string}>('UPDATE scan_usage SET actual_usd=$2,status=$3,finished_at=$4 WHERE id=$1 AND finished_at IS NULL RETURNING day,reserved_usd',[id,cost,status,Date.now()]);
  const row=result.rows[0];if(!row)return false;
  if(cost!==null&&cost>Number(row.reserved_usd)){
   await tx.query('UPDATE scan_daily_spend SET blocked=true,committed_usd=committed_usd+$2 WHERE day=$1',[row.day,cost-Number(row.reserved_usd)]);return true;
  }
  return false;
 });
 if(overrun)throw Error('Scan spending ceiling exceeded');
}
/** Append a bounded operator event message, optionally scoped to a single crew. */
export async function event(db:Sql,crew:string|null,kind:string,message:string,data?:Record<string,unknown>){await db.query('INSERT INTO events(crew_id,kind,message,created_at,data) VALUES($1,$2,$3,$4,$5)',[crew,kind,message.slice(0,400),Date.now(),data?JSON.stringify(data):null]);}
/** Upsert the service's last-seen timestamp and its current readiness details. */
export async function heartbeat(db:Sql,role:string,details:unknown){await db.query('INSERT INTO heartbeats VALUES($1,$2,$3) ON CONFLICT(role) DO UPDATE SET updated_at=excluded.updated_at,details=excluded.details',[role,Date.now(),JSON.stringify(details)]);}
