import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gameIcon} from '../tools/inventory/game-icons.mjs'
import {facetsFor,buildingFilters,hasFilters,matchesFilters} from '../src/asset-tags.mjs'

test('theme controls match explicit zone or asset evidence without assuming a region for unlabelled assets',()=>{
  const f=buildingFilters.parse({theme:'NA'})
  assert.ok(hasFilters(f))
  const match=(name,zoneName)=>matchesFilters(facetsFor({id:'test'},{name,zoneName}),'test',f)
  assert.ok(match('House','NA Residential Low'))
  assert.ok(match('NA_Apartments'))
  assert.ok(!match('EU_Apartments'))
  assert.ok(!match('Nashville Apartments'))
  assert.ok(!match('NA_Apartments','European Residential Medium'))
  assert.throws(()=>buildingFilters.parse({theme:'missing'}))
})

test('local game icons use fixed names with graceful fallback for missing or malformed media',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'local-ui-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const themes=join(dir,'Cities2_Data','StreamingAssets','~UI~','HookUI','Media','Game','Themes')
  await mkdir(themes,{recursive:true})
  await writeFile(join(themes,'North American.svg'),'<svg width="12"></svg>')
  await writeFile(join(themes,'European.svg'),'not an image')
  assert.match(String(await gameIcon('NA',[dir])),/<svg/)
  const native=join(dir,'Cities2_Data','Content','Game','UI','Media','Game','Icons')
  await mkdir(native,{recursive:true})
  await writeFile(join(native,'Roads.svg'),'<svg width="24"></svg>')
  await writeFile(join(native,'Other.svg'),'<svg></svg>')
  assert.match(String(await gameIcon('Roads',[dir])),/width="24"/)
  for(const name of ['Other','roads','Roads.svg','../Icons/Roads','toString'])
    assert.equal(await gameIcon(name,[dir]),undefined)
  for(const name of ['EU','ZoneResidential','../Themes/North American','constructor',null])
    assert.equal(await gameIcon(name,[dir]),undefined)
})
