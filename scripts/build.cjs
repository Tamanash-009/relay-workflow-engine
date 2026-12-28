const fs=require('node:fs')
const {buildSync}=require('esbuild')
const js=buildSync({entryPoints:['ui/root.tsx'],platform:'browser',bundle:true,minify:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},target:'es2022',write:false}).outputFiles[0].text
const css=buildSync({entryPoints:['ui/globals.css'],bundle:true,minify:true,loader:{'.woff2':'dataurl'},write:false}).outputFiles[0].text
const html='<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Relay · Campaign workflows</title><link rel="icon" href="/icon.svg"><link rel="stylesheet" href="/console.css"><script type="module" src="/console.js"></script></head><body><div id="app"></div><noscript>Enable JavaScript to open Relay.</noscript></body></html>'
const welcome=fs.readFileSync('ui/welcome.html','utf8')
const assets={'/workflow.svg':[fs.readFileSync('ui/workflow.svg','utf8'),'image/svg+xml'],'/':[html,'text/html'],'/console.js':[js,'text/javascript'],'/console.css':[css,'text/css'],'/icon.svg':[fs.readFileSync('ui/icon.svg','utf8'),'image/svg+xml'],'/licenses':[fs.readFileSync('ui/geist-license.txt','utf8')+fs.readFileSync('ui/geist-mono-license.txt','utf8'),'text/plain']}
fs.writeFileSync('worker/index.js','const welcome = '+JSON.stringify(welcome)+';\nconst assets = '+JSON.stringify(assets)+';\n'+fs.readFileSync('worker/auth.js','utf8')+'\n'+fs.readFileSync('worker/router.js','utf8'))
