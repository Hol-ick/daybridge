import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {syncBuiltinESMExports} from 'node:module';
const read=fs.readFile;
fs.readFile=async function(path,...args){
  const marker=join(process.env.LOCALAPPDATA,'hold-profile');
  if(String(path)===join(process.env.LOCALAPPDATA,'MARU','environment.json')&&existsSync(marker)){
    await fs.writeFile(join(process.env.LOCALAPPDATA,'profile-blocked'),'ready');
    while(existsSync(marker))await new Promise(resolve=>setTimeout(resolve,10));
  }
  return read.call(this,path,...args);
};
syncBuiltinESMExports();
