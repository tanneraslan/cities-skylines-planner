import test from 'node:test'
import assert from 'node:assert/strict'
import {lotLayout,readLayouts} from '../src/row-state.mjs'

const layout={name:'Narrow detached',depth:6,setback:3.5,spacingM:2,maxCount:8}

test('layouts retain only structural choices, including fractional yards',()=>{
  const source={...layout,name:'  Narrow detached ',start:[11,21],query:'brick',pinned:[{assetId:'example'}],
    filters:{collections:['pack']},maxFloors:3,character:'industrial',snapshot:'demo'}
  assert.deepEqual(lotLayout(source),layout)
  assert.deepEqual(readLayouts(JSON.stringify([source])),[layout])
  const attached={...layout,depth:1,setback:0,spacingM:0,maxCount:1}
  assert.deepEqual(lotLayout(attached),attached)
})

test('saved layouts respect form limits and recover from invalid local entries',()=>{
  for(const input of ['bad json','null','{}','[null,"x",1]'])assert.deepEqual(readLayouts(input),[])
  for(const bad of [{depth:0},{depth:129},{maxCount:13},{maxCount:2.5},{spacingM:2.3},{spacingM:101},
    {setback:-1},{setback:1000.5},{depth:'1'},{setback:null},{name:'   '},{name:'x'.repeat(49)}]){
    assert.equal(lotLayout({...layout,...bad}),null)
    assert.deepEqual(readLayouts(JSON.stringify([{...layout,...bad},layout])),[layout])
  }
  const replacement={...layout,name:layout.name.toUpperCase(),depth:7}
  assert.deepEqual(readLayouts(JSON.stringify([layout,replacement])),[replacement])
})
