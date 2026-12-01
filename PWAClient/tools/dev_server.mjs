// SPDX-License-Identifier: GPL-3.0-or-later
// Loopback development only: static PWA and fixed upstream API/Gateway proxy.
import http from 'node:http';import https from 'node:https';import net from 'node:net';import tls from 'node:tls';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
export function serveDev({port=8080,apiOrigin='http://127.0.0.1:8081',gatewayOrigin='http://127.0.0.1:25166',publicPath='/integral_emulator_pwa/',apiBase='/WAKABA/',gatewayPath='/WAKABA/gb-room-relay',root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')}={}){
 const api=new URL(apiOrigin),gateway=new URL(gatewayOrigin);for(const u of [api,gateway])if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw new Error('fixed HTTP(S) upstream required');
 const inventory=JSON.parse(fs.readFileSync(path.join(root,'public-assets.json'))),files=new Map(Object.keys(inventory).map(n=>[n,fs.readFileSync(path.join(root,n))]));
 let html=files.get('index.html').toString();for(const [key,value] of [['integral-api-base',apiBase],['integral-room-gateway',gatewayPath]])html=html.replace(new RegExp(`(<meta name="${key}" content=")[^"]*(">)`),`$1${value}$2`);files.set('index.html',Buffer.from(html));
 let sw=files.get('service-worker.js').toString(),hash=crypto.createHash('sha256');for(const n of JSON.parse(sw.match(/const ASSETS = (\[.*?\]);/)[1])){hash.update(n);hash.update(files.get(n==='./'?'index.html':n));}files.set('service-worker.js',Buffer.from(sw.replace(/const CACHE = "[^"]+";/,`const CACHE = "integral-pwa-shell-${hash.digest('hex').slice(0,16)}";`)));
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname===publicPath.slice(0,-1)){res.writeHead(307,{Location:publicPath});res.end();return;}
  if(pathname.startsWith(publicPath)){
   const name=pathname.slice(publicPath.length)||'index.html',data=files.get(name);if(req.method!=='GET'||!data){res.writeHead(404);res.end();return;}
   res.writeHead(200,{'Content-Type':inventory[name],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});res.end(data);return;
  }
  const isGateway=pathname===gatewayPath||pathname.startsWith(gatewayPath+'/'),upstream=isGateway?gateway:api;
  if(!isGateway&&!pathname.startsWith(apiBase)){res.writeHead(404);res.end();return;}
  const requestPath=isGateway?req.url:apiBase==='/'?req.url:'/'+req.url.slice(apiBase.length);
  const outgoing=(upstream.protocol==='https:'?https:http).request({protocol:upstream.protocol,hostname:upstream.hostname,port:upstream.port||undefined,path:requestPath,method:req.method,headers:{...req.headers,host:upstream.host}},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});outgoing.on('error',()=>{res.writeHead(502);res.end();});req.pipe(outgoing);
 });
 server.on('upgrade',(req,socket,head)=>{
  if(req.url!==gatewayPath){socket.destroy();return;}
  const connect=gateway.protocol==='https:'?tls.connect:net.connect,options={host:gateway.hostname,port:Number(gateway.port)||(gateway.protocol==='https:'?443:80),...(gateway.protocol==='https:'?{servername:gateway.hostname}:{})};
  const upstream=connect(options,()=>{upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`+Object.entries({...req.headers,host:gateway.host}).map(([k,v])=>`${k}: ${v}\r\n`).join('')+'\r\n');if(head.length)upstream.write(head);socket.pipe(upstream);upstream.pipe(socket);});upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());socket.on('close',()=>upstream.destroy());upstream.on('close',()=>socket.destroy());
 });server.listen(port,'127.0.0.1',()=>console.log('LOCAL_PROXY_READY'));return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const args=process.argv.slice(2);const value=(flag,fallback)=>args.includes(flag)?args[args.indexOf(flag)+1]:fallback;serveDev({port:Number(value('--port','8080')),apiOrigin:value('--api','http://127.0.0.1:8081'),gatewayOrigin:value('--gateway','http://127.0.0.1:25166')});}
