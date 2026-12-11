import fs from 'node:fs';
import vm from 'node:vm';
const root=new URL('../app/src/main/assets/',import.meta.url);
let count=0;
for(const name of fs.readdirSync(root))if(name.endsWith('.js')){new vm.Script(fs.readFileSync(new URL(name,root),'utf8'),{filename:name});count++;}
const html=fs.readFileSync(new URL('index.html',root),'utf8');
for(const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)){new vm.Script(match[1],{filename:'index.html:inline'});count++;}
console.log(`PASS: ${count} JavaScript assets compile.`);
