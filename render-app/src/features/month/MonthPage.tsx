import {useEffect,useMemo,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import {ChevronRight} from 'lucide-react';
import type {Entry} from '../../hooks/household-data';
import type {CategoryBudget} from '../budget/recurring-budgets';
import {appCurrency} from '../../lib/currency';
import {appLocale} from '../../lib/locale';
import {localToday} from '../../lib/dates';
import {displayText,plural} from '../../lib/text';
import {ModuleHeader,MetricStrip} from '../../components/ModuleUI';
import PeriodControl from '../../components/PeriodControl';
import {monthTree,signed,type GroupKey,type MonthNode} from './month-tree';

const money=(n:number)=>new Intl.NumberFormat(appLocale(),{style:'currency',currency:appCurrency()}).format(n/100);
const withSign=(n:number)=>new Intl.NumberFormat(appLocale(),{style:'currency',currency:appCurrency(),signDisplay:'exceptZero'}).format(n/100);
const hints:Partial<Record<GroupKey,string>>={review:'Hors du reste tant que leur nature n’est pas confirmée',transfers:'Ni dépense, ni revenu',planned:'Pas encore réalisées'};

export default function MonthPage({entries,month,setMonth,budgets,accountName,onEdit}:{entries:Entry[];month:string;setMonth:Dispatch<SetStateAction<string>>;budgets:CategoryBudget[];accountName:(entry:Entry)=>string;onEdit:(entry:Entry)=>void}){
 const today=localToday(),{groups,result}=useMemo(()=>monthTree(entries,month,today),[entries,month,today]);
 const [open,setOpen]=useState<Set<string>>(new Set(['spending']));
 useEffect(()=>setOpen(new Set(['spending'])),[month]);
 const toggle=(key:string)=>setOpen(current=>{const next=new Set(current);if(next.has(key))next.delete(key);else next.add(key);return next});
 const cents=(key:GroupKey)=>groups.find(g=>g.group===key)?.cents||0,running=month===today.slice(0,7);
 const operation=(e:Entry,level:number)=><li key={e.id}><button type="button" className={'month-row month-operation level-'+level} onClick={()=>onEdit(e)}>
  <span className="month-label"><b>{displayText(e.label)}</b><small>{[new Date(e.date+'T12:00:00').toLocaleDateString(appLocale(),{day:'numeric',month:'long'}),displayText(accountName(e))].filter(Boolean).join(' · ')}</small></span>
  <span className="month-source"><span className={'flow-tag'+(e.bankTransactionId?'':' flow-review')}>{e.bankTransactionId?'Relevé bancaire':'Saisie manuelle'}</span></span>
  <strong className={e.kind==='income'?'positive':''}>{withSign(signed(e))}</strong></button></li>;
 const node=(n:MonthNode<Entry>,level:number,parent:number,group:GroupKey)=>{
  const expanded=open.has(n.key),limit=group==='spending'&&n.categoryId&&level===1?budgets.find(b=>b.category_id===n.categoryId&&b.month===month+'-01')?.amount_cents??null:null;
  const spent=-n.cents,share=limit?spent/limit:parent?Math.abs(n.cents/parent):0,gap=Math.abs(n.cents)-Math.abs(n.previousCents),over=limit!==null&&spent>limit;
  return <li key={n.key}><button type="button" className={'month-row level-'+level} aria-expanded={expanded} onClick={()=>toggle(n.key)}>
   <ChevronRight size={16} className="month-chevron" aria-hidden/>
   <span className="month-label"><b>{displayText(n.label)}</b><small>{plural(n.count,'opération','opérations')}{level===0&&hints[group]&&<> · <span>{hints[group]}</span></>}</small></span>
   {level>0&&<span className="month-share"><span className={'category-meter tone-'+(over?'red':'green')}><i style={{width:Math.min(100,Math.max(0,share*100))+'%'}}/></span><small>{limit!==null?`${money(Math.max(0,spent))} sur ${money(limit)}`:`${Math.round(share*100)} %`}</small></span>}
   <span className="month-gap" title={running?'Par rapport au mois précédent à la même date':'Par rapport au mois précédent'}>{group!=='planned'&&n.previousCents!==0&&withSign(gap)}</span>
   <strong className={n.cents>0?'positive':''}>{withSign(n.cents)}</strong></button>
   {expanded&&<ul>{n.children.length?n.children.map(c=>node(c,level+1,n.cents,group)):n.entries.map(e=>operation(e,level+1))}</ul>}</li>;
 };
 const counted=groups.filter(g=>g.counted),apart=groups.filter(g=>!g.counted);
 return <div className="module-page month-page"><ModuleHeader title="Mon mois" actions={<>{open.size>0&&<button type="button" className="secondary" onClick={()=>setOpen(new Set())}>Tout replier</button>}<PeriodControl month={month} setMonth={setMonth}/></>}/>
  <MetricStrip items={[{label:'Entrées courantes',value:money(cents('income'))},{label:'Dépenses',value:money(-cents('spending'))},{label:'Épargne et placements',value:money(-cents('savings')||0)},{label:'Reste du mois',value:money(result),tone:result<0?'negative':''}]}/>
  {!groups.length?<div className="card taxonomy-empty">Aucune opération sur ce mois.</div>:<>
   <section className="card month-tree"><div className="module-section-heading"><h2>Du total à la transaction</h2><small className="month-gap-note">{running?'Écart avec le mois précédent à la même date':'Écart avec le mois précédent'}</small></div><ul>{counted.map(g=>node(g,0,0,g.group))}</ul><p className="month-result"><span>Reste du mois</span><strong className={result<0?'negative':''}>{withSign(result)}</strong></p></section>
   {apart.length>0&&<section className="card month-tree"><div className="module-section-heading"><h2>Hors du reste du mois</h2></div><ul>{apart.map(g=>node(g,0,0,g.group))}</ul></section>}</>}
 </div>;
}
