import {budgetMonth,shiftMonth} from '../../lib/period';
import type {Entry} from '../../hooks/household-data';

// One month, from the overall result down to each operation. Amounts are signed (money in +, money out −) so that
// every level is exactly the sum of the level below, and the counted groups add up to what is left of the month.
export type GroupKey='income'|'spending'|'refunds'|'savings'|'loans'|'review'|'transfers'|'planned';
export const monthGroups:{key:GroupKey;label:string;counted:boolean}[]=[
 {key:'income',label:'Entrées courantes',counted:true},{key:'spending',label:'Dépenses',counted:true},{key:'refunds',label:'Remboursements',counted:true},
 {key:'savings',label:'Épargne et placements',counted:true},{key:'loans',label:'Prêts et créances',counted:true},
 {key:'review',label:'À vérifier',counted:false},{key:'transfers',label:'Virements entre vos comptes',counted:false},{key:'planned',label:'À venir',counted:false},
];
type MonthEntry=Pick<Entry,'id'|'kind'|'label'|'amount'|'date'|'frequency'|'incomeAllocation'|'flowType'|'categoryId'|'category'|'subcategoryId'|'subcategory'>;
export type MonthNode<T>={key:string;label:string;cents:number;count:number;previousCents:number;categoryId?:string;children:MonthNode<T>[];entries:T[]};
export type MonthGroup<T>=MonthNode<T>&{group:GroupKey;counted:boolean};

export const signed=(e:Pick<Entry,'kind'|'amount'>)=>e.kind==='income'?e.amount:-e.amount;
export function groupOf(e:MonthEntry,today:string):GroupKey{
 if(e.date>today)return 'planned';
 switch(e.flowType){case 'transfer':return 'transfers';case 'refund':return 'refunds';case 'savings':case 'investment':return 'savings';case 'loan':return 'loans';case 'review':return 'review';default:return e.kind==='income'?'income':'spending'}
}
/** Last day compared in the previous month: the same day while the month is running, else the whole month. */
export function previousCutoff(month:string,today:string){return month===today.slice(0,7)?shiftMonth(month,-1)+'-'+today.slice(8,10):'9999-12-31'}

const total=(rows:Pick<Entry,'kind'|'amount'>[])=>rows.reduce((n,e)=>n+signed(e),0);
const bySize=<T>(a:MonthNode<T>,b:MonthNode<T>)=>Math.abs(b.cents)-Math.abs(a.cents)||a.label.localeCompare(b.label);
const newest=<T extends MonthEntry>(rows:T[])=>[...rows].sort((a,b)=>b.date.localeCompare(a.date)||b.amount-a.amount);
function split<T>(rows:T[],key:(row:T)=>string){const map=new Map<string,T[]>();for(const r of rows)map.set(key(r),[...(map.get(key(r))||[]),r]);return map}

export function monthTree<T extends MonthEntry>(entries:T[],month:string,today:string):{groups:MonthGroup<T>[];result:number}{
 const before=shiftMonth(month,-1),cutoff=previousCutoff(month,today);
 const now=split(entries.filter(e=>budgetMonth(e)===month),e=>groupOf(e,today)),past=split(entries.filter(e=>budgetMonth(e)===before&&e.date<=cutoff&&e.date<=today),e=>groupOf(e,today));
 const groups=monthGroups.flatMap(({key:group,label,counted})=>{
  const rows=now.get(group)||[];if(!rows.length)return [];
  const previous=past.get(group)||[],previousByCategory=split(previous,e=>e.categoryId);
  const children=[...split(rows,e=>e.categoryId)].map(([categoryId,own]):MonthNode<T>=>{
   const key=group+'/'+categoryId,previousOwn=previousByCategory.get(categoryId)||[],parts=split(own,e=>e.subcategoryId||'');
   // A category without any subcategory goes straight to its operations.
   const children=parts.size===1&&parts.has('')?[]:[...parts].map(([id,list]):MonthNode<T>=>({key:key+'/'+(id||'none'),label:id?list[0].subcategory||'Autre':'Sans sous-catégorie',cents:total(list),count:list.length,previousCents:total(previousOwn.filter(e=>(e.subcategoryId||'')===id)),children:[],entries:newest(list)})).sort(bySize);
   return {key,label:own[0].category,categoryId,cents:total(own),count:own.length,previousCents:total(previousOwn),children,entries:children.length?[]:newest(own)};
  }).sort(bySize);
  return [{key:group,group,counted,label,cents:total(rows),count:rows.length,previousCents:total(previous),children,entries:[]}];
 });
 return {groups,result:groups.filter(g=>g.counted).reduce((n,g)=>n+g.cents,0)};
}
