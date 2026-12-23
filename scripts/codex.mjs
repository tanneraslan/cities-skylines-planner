import {mkdirSync,writeFileSync,existsSync,readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {root,dataRoot} from '../src/base.mjs'
const dir=resolve(root,'.codex'),path=resolve(dir,'config.toml')
const quote=s=>JSON.stringify(s.replaceAll('\\','/'))
const contents=[
  '[mcp_servers.city_planner]',
  'command = '+quote(process.execPath),
  'args = ['+quote(resolve(root,'src/mcp.mjs'))+']',
  'cwd = '+quote(resolve(root)),
  'tool_timeout_sec = 90',
  '[mcp_servers.city_planner.env]',
  'PLANNER_HOME = '+quote(dataRoot),''
].join('\n')
if(existsSync(path)){
  if(readFileSync(path,'utf8')!==contents){
    console.log('Existing project config was preserved. Merge the following block if desired.\n'+contents)
    process.exitCode=1
  }else console.log('Local project already configured.')
}else{
  mkdirSync(dir,{recursive:true})
  writeFileSync(path,contents,{flag:'wx'})
  console.log('Created project-only .codex/config.toml. Start a new trusted project session to connect.')
}
