import {budgetMonth,shiftMonth} from '../../lib/period';
import type {Entry} from '../../hooks/household-data';
import {lineMonth,type BudgetLine} from '../annual/annual-budget';
import type {Recurring} from './recurring';

export type ForecastItem={id:string;kind:'income'|'expense';label:string;category_id:string|null;amount_cents:number;cadence:'monthly'|'yearly';start_month:string;end_month:string|null;match_key:string|null;status:'active'|'ignored'};
export type Source='saved'|'detected';
export type FixedItem={id:string;source:Source;kind:'income'|'expense';label:string;categoryId:string|null;amount:number;cadence:'monthly'|'yearly';start:string;end:string|null;months?:number;matchKey:string|null};

/** A detection already handled by the household: same key, or the same item after its amount moved a little. */
export function savedMatch(detected:Recurring,items:ForecastItem[]){
 const stem=(key:string)=>key.slice(0,key.lastIndexOf('|'));
 return items.find(i=>i.match_key===detected.key)||items.find(i=>i.match_key&&stem(i.match_key)===stem(detected.key)&&Math.abs(i.amount_cents-detected.amount)<=detected.amount*0.25);
}
/** Saved items first; sure detections count until corrected; possible ones only wait in `pending`. */
export function fixedItems(items:ForecastItem[],detected:Recurring[],firstMonth:string){
 const saved=items.filter(i=>i.status==='active').map((i):FixedItem=>({id:i.id,source:'saved',kind:i.kind,label:i.label,categoryId:i.category_id,amount:i.amount_cents,cadence:i.cadence,start:i.start_month.slice(0,7),end:i.end_month?i.end_month.slice(0,7):null,matchKey:i.match_key}));
 const open=detected.filter(d=>!savedMatch(d,items)),asItem=(d:Recurring):FixedItem=>({id:d.key,source:'detected',kind:d.kind,label:d.label,categoryId:d.categoryId,amount:d.amount,cadence:'monthly',start:firstMonth,end:null,months:d.months,matchKey:d.key});
 return {fixed:[...saved,...open.filter(d=>d.confidence==='sure').map(asItem)],pending:open.filter(d=>d.confidence==='possible').map(asItem)};
}
export function appliesTo(item:FixedItem,month:string){return month>=item.start&&(!item.end||month<=item.end)&&(item.cadence==='monthly'||month.slice(5)===item.start.slice(5))}

type SpendEntry=Pick<Entry,'kind'|'amount'|'date'|'flowType'|'frequency'|'incomeAllocation'>;
/** Median everyday spending of the last three complete months that hold operations. */
export function usualSpending(entries:SpendEntry[],currentMonth:string):number|null{
 const totals=[1,2,3].map(n=>entries.filter(e=>e.kind==='expense'&&e.flowType==='standard'&&budgetMonth(e)===shiftMonth(currentMonth,-n)).reduce((n,e)=>n+e.amount,0)).filter(n=>n>0).sort((a,b)=>a-b);
 return totals.length<2?null:totals.length===2?Math.round((totals[0]+totals[1])/2):totals[1];
}
export type ForecastMonth={month:string;income:number;fixed:number;variable:number;basis:'budget'|'history'|'none';result:number;cumulative:number;items:FixedItem[]};
/** Coming months. Variable spending is what the annual budget adds on top of the fixed items of each category, so nothing
 *  is counted twice; without a budget for that month, usual spending minus the fixed items. */
export function forecastMonths(fixed:FixedItem[],lines:BudgetLine[],usual:number|null,firstMonth:string,count:number):ForecastMonth[]{
 let cumulative=0;
 return Array.from({length:count},(_,n)=>{
  const month=shiftMonth(firstMonth,n),year=Number(month.slice(0,4)),number=Number(month.slice(5)),items=fixed.filter(i=>appliesTo(i,month)),sum=(rows:FixedItem[])=>rows.reduce((t,i)=>t+i.amount,0);
  const income=sum(items.filter(i=>i.kind==='income')),spending=items.filter(i=>i.kind==='expense'),fixedCents=sum(spending),plan=lines.filter(l=>l.year===year);
  let variable=0,basis:ForecastMonth['basis']='none';
  if(plan.length){basis='budget';for(const category of new Set(plan.map(l=>l.category_id)))variable+=Math.max(0,plan.filter(l=>l.category_id===category).reduce((t,l)=>t+lineMonth(l,number),0)-sum(spending.filter(i=>i.categoryId===category)))}
  else if(usual!==null){basis='history';variable=Math.max(0,usual-fixedCents)}
  const result=income-fixedCents-variable;cumulative+=result;
  return {month,income,fixed:fixedCents,variable,basis,result,cumulative,items};
 });
}
