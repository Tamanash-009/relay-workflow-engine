const fs=require('node:fs')
const {buildSync}=require('esbuild')
const res=buildSync({entryPoints:['edge/main.ts'],bundle:true,platform:'node',format:'esm',target:'es2022',packages:'external',write:false})
const modules={'zod':'zod@4.6.7','drizzle-orm':'drizzle-orm@0.45.4','postgres':'postgres@3.4.12'}
const js=res.outputFiles[0].text.replace(/from "(zod|drizzle-orm|postgres)([^"]*)"/g,(_,p,s)=>'from "npm:'+modules[p]+s+'"')
fs.mkdirSync('edge/release',{recursive:true})
fs.writeFileSync('edge/release/index.js',js)
