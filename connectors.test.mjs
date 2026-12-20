import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { connectors } from './server/connectors.mjs';
const origin='https://example.org';
function setup(){
  const db=new DatabaseSync(':memory:');
  db.exec(readFileSync('schema.sql','utf8'));
  const binding={prepare(sql){
    const stmt=db.prepare(sql);
    return {all:()=>({results:stmt.all()}),bind:(...args)=>({
      first:()=>stmt.get(...args),run:()=>stmt.run(...args)
    })};
  }};
  const post=(ids,headers={})=>connectors(new Request(origin+'/connectors',{
    headers:{origin,'content-type':'application/json',...headers},method:'POST',body:JSON.stringify(ids)
  }),binding);
  const read=async(query='')=>(await connectors(new Request(origin+'/connectors'+query),binding)).json();
  return {db,read,post};
}
test('One handle per request, no live counts, and no low-count lookup',async()=>{
  const {db,read,post}=setup();
  db.exec("INSERT INTO totals VALUES (date('now'),'home',100)");
  for(let i=0;i<17;i++)assert.equal((await post('Example')).status,204);
  assert.deepEqual(await read(),[]);
  assert.equal((await read('?period=all&login=example')).hits,null);
  db.exec("UPDATE totals SET day='path:'||date('now','-1 day') WHERE event='example'");
  assert.deepEqual(await read(),[{login:'example',hits:10}]);
  assert.equal((await read('?login=EXAMPLE')).hits,10);
  assert.equal((await read('?login=unknown')).hits,null);
  db.close();
});
test('Rolling windows include only completed days. Legacy counts only affect all time',async()=>{
  const {db,read}=setup();
  for(const [age,hits] of [[1,9],[7,1],[8,11],[30,12],[31,22]]) {
    db.prepare("INSERT INTO totals VALUES ('path:'||date('now',?),'person',?)").run('-'+age+' days',hits);
  }
  db.exec("INSERT INTO totals VALUES ('connectors','person',45),('connectors','rare',9)");
  for(const [period,hits] of [['week',10],['month',30],['all',100]]) {
    assert.deepEqual(await read('?period='+period),[{login:'person',hits}]);
    assert.equal((await read('?period='+period+'&login=rare')).hits,null);
  }
  db.close();
});
test('Limit repeated reports during one burst',async()=>{
  const {db,post}=setup();
  for(let i=0;i<60;i++)await post('burst');
  assert.equal((await post('Burst')).status,429);
  db.close();
});
test('Respect privacy signals and reject invalid submissions and excluded accounts',async()=>{
  const {db,read,post}=setup();
  for(const headers of [{dnt:'1'},{'sec-gpc':'1'},{origin:'https://other.example'}])
    assert.equal((await post('example',headers)).status,403);
  for(const ids of [[],['alice','bob'],'ghost','dependabot','bad/name',{a:'start',b:'end'}])
    assert.equal((await post(ids)).status,400);
  assert.deepEqual(await read(),[]);
  db.close();
});
