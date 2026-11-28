import type {Sql} from './db.js';
import {WATCH_DEFAULTS,WATCH_COOLDOWN,type WatchSettings} from './watch.js';
export interface WatchRow extends WatchSettings {owner:string;agent:string|null;expires_at:number|null;sealed_key:string|null;last_check_at:number|null;positions_watched:number;actions_taken:number;account_mode:string|null;last_error:string|null}
export async function watchRow(db:Sql,owner:string,lock=false){return (await db.query<WatchRow>('SELECT * FROM liquidation_watch WHERE owner=$1'+(lock?' FOR UPDATE':''),[owner])).rows[0];}
export async function watchEvent(db:Sql,owner:string,kind:string,message:string,data:Record<string,unknown>={}){await db.query('INSERT INTO events(owner,kind,message,created_at,watch_data) VALUES($1,$2,$3,$4,$5)',[owner,'watch_'+kind,message,Date.now(),JSON.stringify(data)]);}
export async function watchStatus(db:Sql,owner:string){
 const row=await watchRow(db,owner);
 const history=(await db.query<{id:string;kind:string;message:string;created_at:number;watch_data:Record<string,unknown>}>("SELECT id,kind,message,created_at,watch_data FROM events WHERE owner=$1 AND kind LIKE 'watch_%' AND kind<>'watch_check' ORDER BY id DESC LIMIT 50",[owner])).rows;
 return {owner,settings:row?{enabled:row.enabled,line:row.line,step:row.step,markets:row.markets}:WATCH_DEFAULTS,agent:row?.agent??null,expiresAt:row?.expires_at??null,lastCheckAt:row?.last_check_at??null,positionsWatched:row?.positions_watched??0,actionsTaken:row?.actions_taken??0,accountMode:row?.account_mode??null,error:row?.last_error??null,history};
}
/** A committed attempt survives process failure and uncertain exchange responses. */
export async function claimWatchAttempt(db:Sql,owner:string,coin:string,cloid:string,now=Date.now(),pendingUntil=now){
 const r=await db.query('INSERT INTO watch_attempts(owner,coin,attempted_at,cloid) VALUES($1,$2,$3,$4) ON CONFLICT(owner,coin) DO UPDATE SET attempted_at=EXCLUDED.attempted_at,cloid=EXCLUDED.cloid WHERE watch_attempts.attempted_at<=$5 RETURNING coin',[owner,coin,pendingUntil,cloid,now-WATCH_COOLDOWN]);
 return r.rows.length>0;
}
