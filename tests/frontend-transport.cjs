'use strict';
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
module.exports = async function transport(root) {
  const local = path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
  const python = process.env.PYTHON || (fs.existsSync(local)?local:'python');
  const env = {...process.env,PYTHONPATH:root,PYTHONIOENCODING:'utf-8'};
  const processHandle = spawn(python,['-u','tests/frontend_bridge.py'],{cwd:root,env,stdio:['pipe','pipe','pipe'],windowsHide:true});
  let nextId=0, readyResolve, stderr='';const trace=[];
  const ready = new Promise(r=>readyResolve=r), pending=new Map(), sockets=new Map();
  const send = data => {trace.push({direction:'out',op:data.op,id:data.id});return processHandle.stdin.write(JSON.stringify(data)+'\n');};
  processHandle.stderr.on('data',d=>stderr+=d.toString());
  readline.createInterface({input:processHandle.stdout}).on('line',line=>{
    const message=JSON.parse(line);
    trace.push({direction:'in',op:message.op,id:message.id,type:message.data?.type});
    if(message.op==='ready')readyResolve();
    else if(message.op==='http'){pending.get(message.id)?.(new Response(JSON.stringify(message.data),{status:message.status}));pending.delete(message.id);}
    else sockets.get(message.id)?.receive(message);
  });
  const timer = setTimeout(()=>readyResolve(new Error(stderr||'ASGI transport did not start')),10000);
  const error = await ready;clearTimeout(timer);if(error){processHandle.kill();throw error;}
  return {
    debug:()=>({trace,stderr}),
    fetch(url,options={}) {
      if(url==='/assets/commanders/catalog.json')return Promise.resolve(new Response(fs.readFileSync(path.join(root,'assets/commanders/catalog.json'))));
      const id=++nextId;
      return new Promise(resolve=>{pending.set(id,resolve);send({op:'http',id,path:new URL(url,'http://testserver').pathname,method:options.method||'GET',body:options.body?JSON.parse(options.body):undefined});});
    },
    WebSocket(w) {
      return class extends w.EventTarget {
        constructor(){super();this.readyState=0;this.id=++nextId;sockets.set(this.id,this);send({op:'open',id:this.id});}
        receive(message){
          const kind=message.op==='open'?'open':message.op==='close'?'close':'message';
          this.readyState=kind==='open'?1:kind==='close'?3:this.readyState;
          const event=kind==='message'?new w.MessageEvent(kind,{data:JSON.stringify(message.data)}):new w.Event(kind);
          this['on'+kind]?.(event);this.dispatchEvent(event);
        }
        send(raw){send({op:'send',id:this.id,data:JSON.parse(raw)});}
        close(){send({op:'close',id:this.id});sockets.delete(this.id);this.readyState=3;}
      };
    },
    async close(){
      const exit = new Promise(resolve=>processHandle.once('exit',resolve));
      send({op:'stop'});processHandle.stdin.end();
      const timer=setTimeout(()=>processHandle.kill(),5000);
      await exit;clearTimeout(timer);
    }
  };
};
