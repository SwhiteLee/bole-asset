(()=>{let e=String.raw`
    "use strict";
    let fatalPosted = false;
    const postFatal = (error, fallback = "Ghostscript worker failed.", files = []) => {
      if (fatalPosted) return;
      fatalPosted = true;
      const transfer = files.map((file) => file.data);
      self.postMessage({ type: "error", name: error?.name || "Error", message: error?.message || String(error || fallback), stack: error?.stack || "", files }, transfer);
    };
    self.addEventListener("error", (event) => {
      postFatal(event.error, event.message || "Ghostscript worker failed to initialize.");
      event.preventDefault();
    });
    self.addEventListener("unhandledrejection", (event) => {
      postFatal(event.reason, "Ghostscript worker promise rejected unexpectedly.");
      event.preventDefault();
    });
    const ensureParent = (FS, path) => {
      const index = path.lastIndexOf("/");
      if (index <= 0) return;
      try { FS.mkdirTree(path.slice(0, index)); } catch (_) {}
    };
    const walkFiles = (FS, root) => {
      const out = [];
      const walk = (dir) => {
        let names;
        try { names = FS.readdir(dir); } catch (_) { return; }
        for (const name of names) {
          if (name === "." || name === "..") continue;
          const full = dir === "/" ? "/" + name : dir.replace(/\/$/, "") + "/" + name;
          let stat;
          try { stat = FS.stat(full); } catch (_) { continue; }
          if (FS.isDir(stat.mode)) walk(full);
          else if (FS.isFile(stat.mode)) out.push(full);
        }
      };
      walk(root);
      return out;
    };
    self.onmessage = async (event) => {
      const { coreJsUrl, wasmBytes, args, files, outputs, collectDirs, dirs } = event.data;
      const recentLogs = [];
      const sendLog = (stream, message) => {
        const text = String(message);
        recentLogs.push(stream + ": " + text);
        if (recentLogs.length > 80) recentLogs.shift();
        self.postMessage({ type: "log", stream, message: text });
      };
      let core = null;
      const collectRequestedFiles = () => {
        if (!core) return [];
        const names = new Set(outputs);
        for (const dir of collectDirs) for (const name of walkFiles(core.FS, dir)) names.add(name);
        const resultFiles = [];
        for (const name of names) {
          try {
            const bytes = core.FS.readFile(name);
            const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            resultFiles.push({ name, data: copy });
          } catch (_) {}
        }
        return resultFiles;
      };
      try {
        importScripts(coreJsUrl);
        if (typeof createGhostscriptCore !== "function") throw new Error("createGhostscriptCore factory was not found.");
        core = await createGhostscriptCore({
          wasmBinary: new Uint8Array(wasmBytes),
          print: (message) => sendLog("stdout", message),
          printErr: (message) => sendLog("stderr", message)
        });
        for (const dir of dirs) { try { core.FS.mkdirTree(dir); } catch (_) {} }
        for (const file of files) {
          ensureParent(core.FS, file.name);
          core.FS.writeFile(file.name, new Uint8Array(file.data));
        }
        let exitCode = 0;
        try {
          const value = core.callMain(args);
          if (typeof value === "number") exitCode = value;
        } catch (error) {
          if (typeof error?.status === "number") exitCode = error.status;
          else throw error;
        }
        if (exitCode !== 0) {
          const detail = recentLogs.length ? "\nRecent CLI output:\n" + recentLogs.slice(-40).join("\n") : "";
          throw new Error("Ghostscript CLI exited with code " + exitCode + detail);
        }
        const resultFiles = collectRequestedFiles();
        const transfer = resultFiles.map((file) => file.data);
        self.postMessage({ type: "done", exitCode, files: resultFiles }, transfer);
      } catch (error) {
        const resultFiles = collectRequestedFiles();
        postFatal(error, "Ghostscript worker failed.", resultFiles);
      }
    };
  `,t=async e=>{if(e instanceof ArrayBuffer)return e.slice(0);if(ArrayBuffer.isView(e))return e.buffer.slice(e.byteOffset,e.byteOffset+e.byteLength);if(e instanceof Blob)return e.arrayBuffer();throw TypeError(`Input data must be Blob, File, ArrayBuffer, or TypedArray.`)},n=()=>{if(typeof Worker>`u`||typeof WebAssembly>`u`)throw Error(`WASM Zoo Ghostscript browser-full requires Web Workers and WebAssembly support.`)},r=()=>{let t=URL.createObjectURL(new Blob([e],{type:`text/javascript`})),n=new Worker(t);return setTimeout(()=>URL.revokeObjectURL(t),0),n};class i{constructor({baseUrl:e,coreJsUrl:t,wasmUrl:n}){this.baseUrl=new URL(e,document.baseURI),this.coreJsUrl=new URL(t||`gs-core.js`,this.baseUrl).href,this.wasmUrl=new URL(n||`gs-core.wasm`,this.baseUrl).href,this.wasm=null,this.disposed=!1}async load(){if(n(),this.wasm)return;let e=await fetch(this.wasmUrl);if(!e.ok)throw Error(`Failed to load Ghostscript WASM: ${e.status} ${e.statusText}`);this.wasm=await e.arrayBuffer()}async exec(e=[],i={}){if(this.disposed)throw Error(`Ghostscript runner has been disposed.`);if(n(),!Array.isArray(e))throw TypeError(`args must be an array of CLI arguments.`);await this.load();let a=[],o=[];for(let e of Array.isArray(i.files)?i.files:[]){if(!e?.name)throw Error(`Every input file needs a virtual filesystem path.`);let n=await t(e.data);a.push({name:e.name,data:n}),o.push(n)}let s=this.wasm.slice(0);o.push(s);let c=typeof i.onLog==`function`?i.onLog:()=>{};return new Promise((t,n)=>{let l=r(),u=!1,d=Number(i.timeoutMs||0),f=null,p=()=>{f&&clearTimeout(f),l.terminate()},m=e=>{u||(u=!0,p(),t(e))},h=e=>{u||(u=!0,p(),n(e))};Number.isFinite(d)&&d>0&&(f=setTimeout(()=>{let e=Error(`Ghostscript CLI timed out after ${d} ms`);e.name=`TimeoutError`,h(e)},d)),l.onmessage=e=>{let t=e.data;if(t?.type===`log`)c({stream:t.stream,message:t.message});else if(t?.type===`done`)m({exitCode:t.exitCode,files:t.files.map(e=>({name:e.name,data:new Uint8Array(e.data)}))});else if(t?.type===`error`){let e=Error(t.message||`Ghostscript worker failed.`);e.name=t.name||`Error`,e.stack=t.stack||e.stack,e.files=Array.isArray(t.files)?t.files.map(e=>({name:e.name,data:new Uint8Array(e.data)})):[],h(e)}},l.onerror=e=>{let t=[e.message,e.filename&&`${e.filename}:${e.lineno||0}:${e.colno||0}`].filter(Boolean).join(` @ `);h(e.error instanceof Error?e.error:Error(t||`Ghostscript worker failed.`))},l.postMessage({coreJsUrl:this.coreJsUrl,wasmBytes:s,args:[...e],files:a,outputs:Array.isArray(i.outputs)?[...i.outputs]:[],collectDirs:Array.isArray(i.collectDirs)?[...i.collectDirs]:[],dirs:Array.isArray(i.dirs)?[...i.dirs]:[]},o)})}dispose(){this.disposed=!0,this.wasm=null}}window.WasmZooGhostscript=Object.freeze({loadHosted:({baseUrl:e,coreJsUrl:t,wasmUrl:n})=>new i({baseUrl:e,coreJsUrl:t,wasmUrl:n}),isSupported:()=>typeof Worker<`u`&&typeof WebAssembly<`u`})})();var e=Object.freeze({apiVersion:1,package:`ghostscript`,name:`Ghostscript`,kind:`cli`,tool:`gs`,defaultProfile:`browser-full`,classicScript:`browser-ghostscript.js`,requires:Object.freeze([`WebAssembly`,`Web Worker`])}),t=null;function n(e){let t=new URL(e||`./`,import.meta.url);return t.pathname.endsWith(`/`)||(t.pathname+=`/`),t}function r(){return globalThis.WasmZooGhostscript}async function i(n){if(r())return r();if(typeof document>`u`)throw Error(`Ghostscript Consumer API requires a browser document to load browser-ghostscript.js.`);if(!t){let i=new URL(e.classicScript,n).href;t=new Promise((e,t)=>{let n=document.createElement(`script`);n.src=i,n.async=!0,n.onload=()=>r()?e(r()):t(Error(`browser-ghostscript.js loaded without exposing WasmZooGhostscript.`)),n.onerror=()=>t(Error(`Failed to load Ghostscript legacy runtime: ${i}`)),document.head.append(n)}).catch(e=>{throw t=null,e})}return t}function a(){return typeof Worker<`u`&&typeof WebAssembly<`u`}function o(e){return e.length?e.join(`
`)+`
`:``}function s(t,n){let r=!1;return Object.freeze({apiVersion:1,package:e.package,kind:e.kind,tool:e.tool,profile:n,async exec(e=[],n={}){if(r)throw Error(`Ghostscript Consumer API runtime has been disposed.`);if(!Array.isArray(e))throw TypeError(`args must be an array of CLI arguments.`);let i=n||{},a=[],s=[],c=typeof i.onLog==`function`?i.onLog:null,l=typeof i.onStdout==`function`?i.onStdout:null,u=typeof i.onStderr==`function`?i.onStderr:null,d=(e={})=>{let t=e.stream===`stdout`?`stdout`:`stderr`,n=String(e.message??``);(t===`stdout`?a:s).push(n),c?.({stream:t,message:n}),t===`stdout`?l?.(n):u?.(n)},{onLog:f,onStdout:p,onStderr:m,...h}=i,g=await t.exec([...e],{...h,onLog:d});return{exitCode:Number(g?.exitCode??0),stdout:typeof g?.stdout==`string`?g.stdout:o(a),stderr:typeof g?.stderr==`string`?g.stderr:o(s),files:Array.isArray(g?.files)?g.files:[]}},dispose(){r||(r=!0,typeof t.dispose==`function`&&t.dispose())}})}async function c(t={}){if(!a())throw Error(`Ghostscript Consumer API is not supported in this browser context. Required: `+e.requires.join(`, `)+`.`);let r=n(t.baseUrl),o=(await i(r)).loadHosted({baseUrl:r.href,coreJsUrl:t.coreJsUrl?new URL(t.coreJsUrl,r).href:void 0,wasmUrl:t.wasmUrl?new URL(t.wasmUrl,r).href:void 0});return typeof o.load==`function`&&await o.load(),s(o,t.profile||e.defaultProfile)}Object.freeze({API_VERSION:1,packageInfo:e,isSupported:a,load:c});var l=`browser-full`,u=Object.freeze({coreJsUrl:new URL(new URL(`gs-core-DuYbmmam.js`,import.meta.url).href,``+import.meta.url).href,wasmUrl:new URL(new URL(`gs-core-CfF09MT_.wasm`,import.meta.url).href,``+import.meta.url).href});async function d(e={}){if(e.profile&&e.profile!==`browser-full`)throw RangeError(`@wasm-zoo/ghostscript bundles only browser-full; requested `+e.profile);return c({...e,profile:l,coreJsUrl:e.coreJsUrl||u.coreJsUrl,wasmUrl:e.wasmUrl||u.wasmUrl})}Object.freeze({API_VERSION:1,packageInfo:e,isSupported:a,distributionProfile:l,assets:u,load:d});export{d as load};