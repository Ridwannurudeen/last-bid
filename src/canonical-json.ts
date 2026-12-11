export function stable(value:unknown):string {
  if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
  if(typeof value==='number'&&Number.isFinite(value))return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
  if(value&&Object.getPrototypeOf(value)===Object.prototype){
    const record=value as Record<string,unknown>;
    return '{'+Object.keys(record).sort().map(k=>JSON.stringify(k)+':'+stable(record[k])).join(',')+'}';
  }
  throw Error('Not canonical JSON');
}
