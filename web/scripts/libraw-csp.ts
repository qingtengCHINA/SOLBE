/**
 * libraw-wasm builds its C++ bindings with `new Function`, which the site's Content-Security-Policy forbids.
 * This Vite plugin swaps the two places for closures that do the same. The build stops if the package changes shape.
 */
export function rewrite(code: string) {
  // embind craftInvokerFunction: e = argument types, r = is a method, t = returns a value, i = needs a destructor list, o = argument count.
  const invoker = /new Function\(_,\w\)/, head = /function \w+\(e,r,t,n\)\{var i=\w+\(e\),o=e\.length-2,s=\[\],l=\["fn"\]/;
  const closure = '((...A)=>{const[,,inv,fn,run,ret,self]=A,to=A.slice(7,7+o),drop=A.slice(7+o),first=r?1:2;return function(...a){const D=i?[]:null,W=r?[self(D,this)]:[];for(let k=0;k<o;++k)W.push(to[k](D,a[k]));const rv=inv(fn,...W);if(i)run(D);else for(let k=first,q=0;k<e.length;++k)if(e[k].destructorFunction!==null)drop[q++](W[k-first]);if(t)return ret(rv)}})';
  // emval method caller: t = 0 call, 1 method, 2 constructor, 3 cast; l = argument readers, n = argument stride.
  const caller = /new Function\(Object\.keys\(u\),v\)\(\.\.\.Object\.values\(u\)\)/, parts = /u=\{toValue:(\w+)\.toValue\}[\s\S]{0,260}?u\.getStringOrSymbol=(\w+)[\s\S]{0,200}?u\.toReturnWire=s,u\.emval_returnValue=(\w+)/.exec(code);
  if (!parts || !head.test(code) || !invoker.test(code) || !caller.test(code) || code.match(/new Function\(/g)!.length !== 2) throw new Error('libraw-wasm changed: check scripts/libraw-csp.ts');
  const [, V, name, give] = parts;
  return code.replace(invoker, () => closure).replace(caller, () => `((handle,methodName,destructorsRef,args)=>{const a=l.map((h,w)=>h(args+w*n)),x=t===0?${V}.toValue(handle)(...a):t===1?${V}.toValue(handle)[${name}(methodName)](...a):t===2?new(${V}.toValue(handle))(...a):a.at(-1);if(!i.isVoid)return ${give}(s,destructorsRef,x)})`);
}
export const librawCSP = () => ({ name: 'libraw-csp', enforce: 'pre' as const, transform: (code: string, id: string) => (/libraw-wasm\/dist\/(worker|libraw)\.js/.test(id) ? { code: rewrite(code), map: null } : null) });
