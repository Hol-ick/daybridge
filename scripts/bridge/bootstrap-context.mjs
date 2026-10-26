import { isAbsolute, join, resolve } from 'node:path';
import { readJsonStrictSync, StoreError } from '../storage/json-store.mjs';

export function bootstrapContext({appData, env = process.env}) {
  const locationPath = env.DAYBRIDGE_LOCATION_PATH || join(appData,'Daybridge/storage-location.json');
  const profilePath = env.MARU_ENV_PROFILE || join(appData,'MARU/environment.json');
  if (![locationPath,profilePath].every(isAbsolute)) throw new StoreError('runtime_context_invalid','Runtime context paths must be absolute.');
  const stored=readJsonStrictSync(locationPath);
  if(stored && (typeof stored.dataDirectory!=='string'||!isAbsolute(stored.dataDirectory))) {
    throw new StoreError('pointer_invalid','Storage pointer is invalid; preserve it.');
  }
  const selected=stored?.dataDirectory || env.DAYBRIDGE_DATA_DIR || join(appData,'Daybridge');
  if(!isAbsolute(selected))throw new StoreError('runtime_context_invalid','Data path must be absolute.');
  const dataDir=resolve(selected);
  if(env.DAYBRIDGE_EXPECTED_DATA_DIR && resolve(env.DAYBRIDGE_EXPECTED_DATA_DIR).toLowerCase()!==dataDir.toLowerCase()) {
    throw new StoreError('native_data_context_mismatch','Native and bridge data paths disagree; no data was changed.');
  }
  return {dataDir,locationPath:resolve(locationPath),profilePath:resolve(profilePath),
    source:stored?'pointer':env.DAYBRIDGE_DATA_DIR?'environment':'default'};
}
