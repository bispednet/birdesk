// Development only. One Rust application child; no Python/Go service.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const at=process.argv.indexOf('--port');const port=at>=0?Number(process.argv[at+1]):Number(process.env.PORT||4173);
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid dev port');
const binary=process.env.BIRDESK_SERVER_BINARY||path.join(root,'target/debug/birdesk-server');
await fs.access(binary);
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'birdesk-dev-'));await fs.chmod(dir,0o700);
const state=path.join(root,'.dev-state');await fs.mkdir(state,{recursive:true,mode:0o700});
const credentials={username:'birdesk-dev-admin',password:randomBytes(32).toString('base64url'),temporary:true};
await fs.writeFile(path.join(state,'credentials.json'),JSON.stringify(credentials),{mode:0o600});
const env={...process.env,BIRDESK_DATA_DIR:dir,BIRDESK_PUBLIC_URL:`http://127.0.0.1:${port}`,BIRDESK_ENV:'development',BIRDESK_HTTP_BIND:'127.0.0.1:8090',BIRDESK_NATIVE_API_URL:'http://127.0.0.1:23114',BIRDESK_RENDEZVOUS_PORT:'23116',BIRDESK_RELAY_HOST:'127.0.0.1',BIRDESK_SECRET_KEY:randomBytes(32).toString('base64'),BIRDESK_BRIDGE_KEY:randomBytes(48).toString('base64url'),BIRDESK_ADMIN_USERNAME:credentials.username,BIRDESK_ADMIN_PASSWORD:credentials.password,BIRDESK_REQUIRE_MFA:'true',RUST_LOG:'warn'};
const children=[];let finishing=false;
async function finish(code=0){if(finishing)return;finishing=true;for(const p of children)p.kill('SIGTERM');await fs.rm(path.join(state,'credentials.json'),{force:true});await fs.rm(dir,{recursive:true,force:true});process.exit(code);}
process.on('SIGINT',()=>finish());process.on('SIGTERM',()=>finish());
const server=spawn(binary,[],{cwd:root,env,stdio:['ignore','inherit','inherit']});children.push(server);server.on('exit',c=>{if(!finishing)finish(c||1)});
let ready=false;for(let i=0;i<100;i++){try{const r=await fetch('http://127.0.0.1:8090/readyz');if(r.ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,150));}if(!ready)await finish(1);
console.log('Temporary Rust monolith ready. Local-only credentials in .dev-state/credentials.json. No real data loaded.');
const web=spawn('npm',['--prefix',path.join(root,'smartassist/portal'),'run','dev','--','--host','127.0.0.1','--port',String(port)],{cwd:root,env:process.env,stdio:'inherit'});children.push(web);web.on('exit',c=>finish(c||0));
