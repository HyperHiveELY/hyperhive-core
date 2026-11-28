import {type Hex} from 'viem';
import {type Database,type Sql} from './db.js';
import {hash} from './domain.js';
import {cardDigest} from './card-signing.js';
import {merkleRoot} from './proof.js';
import {merkleProof,verifyMerkleProof} from './merkle-proof.js';

export type DecisionOutcome='PROPOSED'|'PASSED'|'KILLED'|'REJECTED_BY_SIZER'|'EXECUTED';
export interface DecisionEntry {
  v:1;crewId:string;seq:number;revision:number;decisionId:string;cardId:Hex;cardHash:Hex;
  models:{scout:string|null;skeptic:string|null};promptHash:Hex|null;skepticPromptHash:Hex|null;
  inputsHash:Hex|null;policyHash:Hex|null;coin:string;direction:string;outcome:DecisionOutcome;
  reasonCode:string;reason:string;timestamp:number;
}
export type DecisionRecord=DecisionEntry&{leaf:Hex};
export interface CardRoot {hour:string|number;root:Hex;count:number;status:string;tx:string|null}
type LogRow={body:DecisionEntry;leaf:Hex};
type Input=Omit<DecisionEntry,'v'|'seq'|'revision'|'timestamp'>;
/** A separate domain keeps a card commitment distinct from a signed slip digest. */
export const decisionLeaf=(entry:DecisionEntry):Hex=>hash({domain:'HyperHive/decision/v1',entry});
const record=(row:LogRow):DecisionRecord=>({...row.body,leaf:row.leaf});

/** Call inside a transaction. Crew locking makes card numbers gapless, including rollbacks. */
export async function appendDecision(tx:Sql,input:Input):Promise<DecisionRecord>{
  if(!(await tx.query('SELECT id FROM crews WHERE id=$1 FOR UPDATE',[input.crewId])).rows.length)throw Error('Crew not found');
  const existing=(await tx.query<LogRow>('SELECT body,leaf FROM decision_log WHERE crew_id=$1 AND decision_id=$2 ORDER BY revision',[input.crewId,input.decisionId])).rows;
  const duplicate=existing.find(r=>r.body.outcome===input.outcome);if(duplicate)return record(duplicate);
  const state=(await tx.query<{closed_hour:string}>('SELECT closed_hour FROM decision_archive_state WHERE id=1 FOR UPDATE')).rows[0];
  const timestamp=Date.now();if(Math.floor(timestamp/3600000)<=Number(state.closed_hour))throw Error('Decision clock is behind the closed archive');
  const seq=existing[0]?.body.seq??Number((await tx.query<{seq:number}>('SELECT coalesce(max(seq),0)+1 seq FROM decision_log WHERE crew_id=$1',[input.crewId])).rows[0].seq);
  const entry:DecisionEntry={...input,v:1,seq,revision:existing.length+1,timestamp,reason:input.reason.replace(/\s+/g,' ').slice(0,400)};
  const leaf=decisionLeaf(entry);
  await tx.query('INSERT INTO decision_log(crew_id,seq,revision,decision_id,card_id,outcome,body,leaf,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[entry.crewId,seq,entry.revision,entry.decisionId,entry.cardId,entry.outcome,JSON.stringify(entry),leaf,timestamp]);
  return {...entry,leaf};
}
/** Capture only public card metadata, without publishing prompts or market input payloads. */
export function decisionInput(crewId:string,decisionId:string,id:Hex,body:any,verdict:unknown,createdAt:number,outcome:DecisionOutcome,reasonCode:string,reason:string):Input{
  return {crewId,decisionId,cardId:id,cardHash:cardDigest({id,crewId,body,verdict,createdAt}),models:{scout:body.model??null,skeptic:body.skepticModel??null},promptHash:body.promptHash??null,skepticPromptHash:body.skepticPromptHash??null,inputsHash:body.inputsHash??null,policyHash:body.policyHash??null,coin:body.card.market,direction:body.card.side,outcome,reasonCode,reason};
}
/** Update execution status and append its public outcome atomically; owner cards stay outside the AI log. */
export async function recordCardStatus(db:Database,id:Hex,status:string,reasonCode:string,reason:string,onlyStatus?:string){
  return db.transaction(async tx=>{
    const card=(await tx.query<{crew_id:string}>('SELECT crew_id FROM cards WHERE id=$1',[id])).rows[0];if(!card)return;
    await tx.query('SELECT id FROM crews WHERE id=$1 FOR UPDATE',[card.crew_id]);
    const changed=await tx.query('UPDATE cards SET status=$2,reason=$3,updated_at=$4 WHERE id=$1 AND ($5::text IS NULL OR status=$5) RETURNING id',[id,status,reason,Date.now(),onlyStatus??null]);
    if(!changed.rows.length)return;
    const previous=(await tx.query<LogRow>('SELECT body,leaf FROM decision_log WHERE card_id=$1 ORDER BY revision DESC LIMIT 1',[id])).rows[0];
    if(previous)await appendDecision(tx,{...previous.body,outcome:status==='FILLED'?'EXECUTED':'REJECTED_BY_SIZER',reasonCode,reason});
  });
}
/** Seal completed hours under the same lock as appenders; an archived tree never changes. */
export async function archiveDecisions(db:Database,now=Date.now()){
  return db.transaction(async tx=>{
    const state=(await tx.query<{closed_hour:string}>('SELECT closed_hour FROM decision_archive_state WHERE id=1 FOR UPDATE')).rows[0];
    const last=Math.floor((now-5*60000)/3600000)-1,closed=Number(state.closed_hour);
    const earliest=(await tx.query<{at:number|null}>('SELECT min(created_at) at FROM decision_log')).rows[0].at;
    const first=closed?closed+1:earliest!==null?Math.floor(earliest/3600000):last;
    for(let hour=first;hour<=Math.min(last,first+167);hour++){
      const rows=(await tx.query<{leaf:Hex}>('SELECT leaf FROM decision_log WHERE created_at >= $1 AND created_at < $2',[hour*3600000,(hour+1)*3600000])).rows;
      await tx.query('INSERT INTO card_roots(hour,root,count) VALUES($1,$2,$3)',[hour,merkleRoot(rows.map(r=>r.leaf)),rows.length]);
      await tx.query('UPDATE decision_archive_state SET closed_hour=$1 WHERE id=1',[hour]);
    }
  });
}
/** Read a frozen hourly tree and verify its stored leaves before publishing or proving it. */
export async function decisionHour(db:Sql,hour:number){
  const entries=(await db.query<LogRow>('SELECT body,leaf FROM decision_log WHERE created_at >= $1 AND created_at < $2 ORDER BY crew_id,seq,revision',[hour*3600000,(hour+1)*3600000])).rows.map(record);
  const root=(await db.query<CardRoot>('SELECT * FROM card_roots WHERE hour=$1',[hour])).rows[0]??null;
  if(entries.some(({leaf,...entry})=>decisionLeaf(entry)!==leaf))throw Error('Decision leaf mismatch');
  if(root&&(root.count!==entries.length||root.root!==merkleRoot(entries.map(e=>e.leaf))))throw Error('Decision archive mismatch');
  return {hour,entries,root};
}
/** Page by card number (inclusive), returning all immutable outcomes and available inclusion paths. */
export async function decisionPage(db:Sql,crewId:string,from=1,limit=25){
  const numbers=(await db.query<{seq:number}>('SELECT DISTINCT seq FROM decision_log WHERE crew_id=$1 AND seq >= $2 ORDER BY seq LIMIT $3',[crewId,from,limit+1])).rows;
  const selected=numbers.slice(0,limit),nextFrom=numbers[limit]?.seq??null;
  if(!selected.length)return {decisions:[],nextFrom};
  const rows=(await db.query<LogRow>('SELECT body,leaf FROM decision_log WHERE crew_id=$1 AND seq >= $2 AND seq <= $3 ORDER BY seq,revision',[crewId,selected[0].seq,selected.at(-1)!.seq])).rows.map(record);
  const hours=new Map<number,Awaited<ReturnType<typeof decisionHour>>>();
  for(const r of rows){const hour=Math.floor(r.timestamp/3600000);if(!hours.has(hour))hours.set(hour,await decisionHour(db,hour));}
  const decisions=selected.map(({seq})=>{
    const history=rows.filter(r=>r.seq===seq).map(r=>{const hour=Math.floor(r.timestamp/3600000),archive=hours.get(hour)!;return {...r,hour,root:archive.root,proof:archive.root?merkleProof(archive.entries.map(e=>e.leaf),r.leaf):null};});
    return {...history.at(-1)!,history};
  });
  return {decisions,nextFrom};
}
/** Verify every per-card number, outcome revision, domain-separated leaf and supplied hourly path. */
export function verifyDecisionRows(rows:Awaited<ReturnType<typeof decisionPage>>['decisions'],crewId:string){
  let seq=1;
  for(const row of rows){
    if(row.seq!==seq++||!row.history.length)throw Error('Decision sequence gap');
    for(const [index,item] of row.history.entries()){
      const {leaf,hour,root,proof,...entry}=item;
      if(entry.crewId!==crewId||entry.seq!==row.seq||entry.decisionId!==row.decisionId||entry.revision!==index+1||decisionLeaf(entry)!==leaf)throw Error('Decision content mismatch');
      if(hour!==Math.floor(entry.timestamp/3600000)||!root||Number(root.hour)!==hour||!proof||!verifyMerkleProof(leaf,proof,root.root))throw Error('Decision hourly proof missing or invalid');
    }
  }
  return rows.length;
}
