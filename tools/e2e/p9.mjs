import { open, quickAuto } from './lib.mjs';
const S = await open('16:9'); await quickAuto(S);
console.log(await S.ev('__reelfx.state.text'));
console.log('ERR', JSON.stringify(S.errors)); await S.b.close();
