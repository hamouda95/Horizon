import {expect,it} from 'vitest';
import {monthTree,previousCutoff,type MonthNode} from './month-tree';
import {financialPeriod} from '../../lib/finance-engine';
import type {Entry} from '../../hooks/household-data';
let n=0;
const e=(kind:'income'|'expense',amount:number,date:string,x:Partial<Entry>={}):Entry=>({id:'e'+n++,kind,label:'x',category:'Courses',categoryId:'c',subcategoryId:null,amount,date,frequency:'monthly',incomeAllocation:'calendar',expenseType:null,bankTransactionId:null,personId:null,flowType:'standard',...x} as Entry);
const rows=[e('income',300000,'2026-12-01',{categoryId:'i',category:'Salaire'}),e('expense',5000,'2026-12-05',{subcategoryId:'s',subcategory:'Marché'}),e('expense',2000,'2026-12-09'),e('expense',90000,'2026-12-03',{categoryId:'l',category:'Logement'}),
 e('income',1000,'2026-12-04',{flowType:'refund'}),e('expense',20000,'2026-12-06',{flowType:'savings',categoryId:'v'}),e('expense',75000,'2026-12-10',{flowType:'transfer'}),e('income',4000,'2026-12-11',{flowType:'review'}),e('expense',999,'2026-12-30'),e('expense',7000,'2026-11-08'),e('expense',8000,'2026-11-28')];
const today='2026-12-15',tree=monthTree(rows,'2026-12',today),group=(k:string)=>tree.groups.find(g=>g.key===k)!;

it('donne à chaque niveau la somme exacte du niveau inférieur',()=>{
 const check=(node:MonthNode<Entry>)=>{const below=node.children.length?node.children.reduce((s,c)=>s+c.cents,0):node.entries.reduce((s,x)=>s+(x.kind==='income'?x.amount:-x.amount),0);expect(below).toBe(node.cents);node.children.forEach(check)};
 tree.groups.forEach(check);expect(tree.groups.reduce((s,g)=>s+g.count,0)).toBe(9);
});
it('retrouve le reste du mois du moteur financier',()=>{expect(tree.result).toBe(financialPeriod(rows,'2026-12',today).balance);expect(tree.result).toBe(300000-97000+1000-20000)});
it('sépare virements, opérations à vérifier et à venir du reste',()=>{expect(['review','transfers','planned'].map(k=>[group(k).cents,group(k).counted])).toEqual([[4000,false],[-75000,false],[-999,false]])});
it('trie par montant et n’ajoute un niveau que s’il existe des sous-catégories',()=>{
 const spending=group('spending');expect(spending.children.map(c=>c.label)).toEqual(['Logement','Courses']);expect(spending.children[0].entries).toHaveLength(1);
 expect(spending.children[1].children.map(c=>[c.label,c.cents])).toEqual([['Marché',-5000],['Sans sous-catégorie',-2000]]);
});
it('compare au mois précédent à la même date tant que le mois est en cours',()=>{expect(group('spending').previousCents).toBe(-7000);expect(monthTree(rows,'2026-12','2027-01-10').groups.find(g=>g.key==='spending')!.previousCents).toBe(-15000);expect(previousCutoff('2026-12',today)).toBe('2026-11-15')});
