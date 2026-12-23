import { parseArgs } from 'node:util';
import { scanInventory } from './index.mjs';

try {
  const {values}=parseArgs({options:{
    root:{type:'string'},query:{type:'string'},assets:{type:'boolean'},json:{type:'boolean'},help:{type:'boolean'}
  }});
  if(values.help) {
    console.log('node tools/inventory/cli.mjs [--root <game data folder>] [--query <package name, tag or id>] [--assets] [--json]');
    console.log('Private data. Summary by default. --json includes matching package records. --assets reads building headers from enabled packages.');
  } else {
    const result=await scanInventory({gameRoot:values.root, query:values.query,includeAssets:values.assets});
    const {packages,...summary}=result;
    console.log(JSON.stringify(values.json?result:summary,null,2));
  }
} catch {
  console.error('Inventory unavailable. Check your game data folder and arguments with --help.');
  process.exitCode=1;
}
