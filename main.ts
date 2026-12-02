// A tiny spreadsheet: make.fun's formula subset (SPEC.md), evaluated lazily; cells on a reference cycle are #CIRC!
import{mkdirSync,readdirSync,readFileSync,writeFileSync}from'node:fs'
const I=process.env.MAKEFUN_INPUT_DIR??'/input',O=process.env.MAKEFUN_OUTPUT_DIR??'/output'
const E=e=>({e}),X=v=>v?.e,V=E('#VALUE!'),NA=E('#N/A'),NUM=E('#NUM!'),D0=E('#DIV/0!'),T=v=>typeof v
// tree nodes: [l,v] [g,c1,r1,c2,r2,single] [n] [f,name,args] [u,op,a] [p,a] [b,op,a,b]
const TOK=/\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?[1-9]\d{0,2}(?::\$?[A-Z]\$?[1-9]\d{0,2})?)(?![\w.(])|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y
const parse=s=>{
let t=[],m,i=0,op=v=>t[i]?.[5]==v
for(TOK.lastIndex=0;m=TOK.exec(s);)t.push(m)
const bin=(next,ops)=>()=>{let a=next();while(ops.includes(t[i]?.[5]))a=['b',t[i++][5],a,next()];return a}
const prim=()=>{let[,n,q,r,w]=t[i++],a=[]
if(n)return['l',+n]
if(q)return['l',q.slice(1,-1).replaceAll('""','"')]
if(r){const[p,k=p]=r.replace(/\$/g,'').split(':').map(x=>[x.charCodeAt(0)-64,+x.slice(1)])
return['g',Math.min(p[0],k[0]),Math.min(p[1],k[1]),Math.max(p[0],k[0]),Math.max(p[1],k[1]),p==k]}
if(w){w=w.toUpperCase()
if(!op('('))return w=='TRUE'||w=='FALSE'?['l',w=='TRUE']:['n']
i++;if(!op(')'))for(a.push(cmp());op(',');)i++,a.push(cmp())
i++;return['f',w,a]}
a=cmp();i++;return a}
const un=()=>op('-')||op('+')?['u',t[i++][5],un()]:prim()
const pct=()=>{let a=un();while(op('%'))i++,a=['p',a];return a}
const cmp=bin(bin(bin(bin(bin(pct,['^']),['*','/']),['+','-']),['&']),'= <> < > <= >='.split(' '))
return cmp()}
const rects=(n,out)=>(n[0]=='g'?out.push(n):n.forEach(x=>Array.isArray(x)&&rects(x,out)),out)

const num=v=>T(v)=='number'||X(v)?v:v==null||v===false?0:v===true?1
:(m=>m?m[1]/(m[2]?100:1):V)(/^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(%?)\s*$/i.exec(v))
const txt=v=>T(v)=='string'||X(v)?v:v==null?'':T(v)=='boolean'?(''+v).toUpperCase():v?''+ +v.toPrecision(15):'0'
const bool=v=>T(v)=='boolean'||X(v)?v:v==null?false:T(v)=='number'?v!=0:(v=v.toUpperCase())=='TRUE'||(v=='FALSE'?false:V)
const rk=v=>T(v)=='number'?0:T(v)=='string'?1:2
const ord=(a,b)=>{if(a==null&&b==null)return 0
if(a==null)a=[0,'',false][rk(b)]
if(b==null)b=[0,'',false][rk(a)]
const d=rk(a)-rk(b);if(d)return d
if(rk(a)==1)a=a.toLowerCase(),b=b.toLowerCase()
return a<b?-1:a>b?1:0}
// v's 0-based position in list by match type t, -1 for none
const look=(v,list,t)=>{let f=-1,k=-1
for(const x of list){k++
if(x==null||X(x)||rk(x)!=rk(v))continue
const o=ord(x,v)
if(!t){if(!o)return k}else if(t*o<=0)f=k;else break}
return f}
const fin=x=>Number.isFinite(x)?x:NUM,day=n=>n>=61&&n<=2958465

// at: r*32+c to {v} a constant or {a,v} a formula
let at,circ
const cell=(c,r)=>{const x=at.get(r*32+c)
if(!x?.a)return x?x.v:null
if(circ.has(x))return E('#CIRC!')
return x.v??=ev(x.a)??0}
const cells=g=>{const out=[];for(let r=g[2];r<=g[4];r++)for(let c=g[1];c<=g[3];c++)out.push(cell(c,r));return out}
const ev=n=>{const[k,o,a,b]=n
if(k=='l')return o
if(k=='g')return n[5]?cell(o,a):V
if(k=='n')return E('#NAME?')
if(k=='f')return call(o,a)
if(k=='p')return(x=>X(x)?x:x/100)(num(ev(o)))
if(k=='u')return o=='+'?ev(a):(x=>X(x)?x:x?-x:0)(num(ev(a)))
return op2(o,ev(a),ev(b))}
const op2=(o,a,b)=>{if(o=='&')return X(a=txt(a))?a:X(b=txt(b))?b:a+b
if(/[=<>]/.test(o)){if(X(a))return a;if(X(b))return b;const d=ord(a,b)
return o=='='?!d:o=='<>'?!!d:o=='<'?d<0:o=='>'?d>0:o=='<='?d<=0:d>=0}
const x=num(a),y=num(b)
if(X(x))return x;if(X(y))return y
if(o=='/'&&!y)return D0
if(o=='^'&&!x)return!y?NUM:y<0?D0:0
return fin(o=='+'?x+y:o=='-'?x-y:o=='*'?x*y:o=='/'?x/y:Math.pow(x,y))}

const call=(f,a)=>{const n=a.length,arg=k=>ev(a[k]),iarg=k=>(v=>X(v)?v:Math.trunc(v))(num(arg(k))),g=a[f=='INDEX'?0:1],
each=x=>x[0]=='g'?cells(x):[ev(x)]
if(/^(SUM|AVERAGE|MIN|MAX)$/.test(f)){const xs=[]
for(const x of a)for(let v of x[0]=='g'?cells(x):[num(ev(x))]){if(X(v))return v;if(T(v)=='number')xs.push(v)}
if(f[1]=='I'||f[1]=='A')return xs.length?Math[f.toLowerCase()](...xs):0
let s=0;for(const x of xs)s+=x
return f=='SUM'?fin(s):xs.length?fin(s/xs.length):D0}
if(f=='COUNT'){let c=0
for(const x of a)for(const v of each(x))c+=T(v)=='number'||x[0]!='g'&&(T(v)=='boolean'||T(v)=='string'&&!X(num(v)))
return c}
if(f=='CONCAT'){let s=''
for(const x of a)for(let v of each(x)){if(X(v=txt(v)))return v;s+=v}
return s}
const[lo,hi]={IF:[2,3],VLOOKUP:[3,4],INDEX:[2,3],MATCH:[2,3],LEFT:[1,2],RIGHT:[1,2],DATE:[3,3]}[f]??[1,1]
if(!/^(IF|VLOOKUP|INDEX|MATCH|LEFT|RIGHT|LEN|DATE|YEAR|MONTH|DAY)$/.test(f))return E('#NAME?')
if(n<lo||n>hi)return V
if(f=='IF'){const c=bool(arg(0));return X(c)?c:c?arg(1):n==3?arg(2):false}
if(f=='VLOOKUP'||f=='MATCH'){const v=arg(0)
if(X(v))return v;if(v==null)return NA;if(g[0]!='g')return V
const c=n>2?iarg(2):1;if(X(c))return c
if(f=='MATCH'){if(g[2]!=g[4]&&g[1]!=g[3])return NA
const k=look(v,cells(g),Math.sign(c));return k<0?NA:k+1}
const ap=n>3?bool(arg(3)):true;if(X(ap))return ap
if(c<1)return V;if(c>g[3]-g[1]+1)return E('#REF!')
const k=look(v,cells(['g',g[1],g[2],g[1],g[4]]),ap?1:0)
return k<0?NA:cell(g[1]+c-1,g[2]+k)}
if(f=='INDEX'){if(g[0]!='g')return V
let r=iarg(1),c=1;if(X(r))return r
if(n>2){if(X(c=iarg(2)))return c}else if(g[2]==g[4]&&g[3]>g[1])c=r,r=1
if(r<1||c<1)return V
return r>g[4]-g[2]+1||c>g[3]-g[1]+1?E('#REF!'):cell(g[1]+c-1,g[2]+r-1)}
if(f=='DATE'){const p=[]
for(let k=0;k<3;k++)if(X(p[k]=iarg(k)))return p[k]
if(p[0]<1900||p[0]>9999)return NUM
// serial 25569 is 1970-01-01
const s=Date.UTC(p[0],p[1]-1,p[2])/864e5+25569;return day(s)?s:NUM}
let t=txt(arg(0))
if(f=='LEN')return X(t)?t:t.length
if(f[0]=='L'||f[0]=='R'){if(X(t))return t
const k=n>1?iarg(1):1
return X(k)?k:k<0?V:f=='LEFT'?t.slice(0,k):k?t.slice(-k):''}
if(X(t=num(arg(0))))return t
if(!day(t=Math.floor(t)))return NUM
const d=new Date((t-25569)*864e5)
return f=='YEAR'?d.getUTCFullYear():f=='MONTH'?d.getUTCMonth()+1:d.getUTCDate()}

const show=v=>X(v)||(T(v)=='string'?JSON.stringify(v):T(v)=='boolean'?(''+v).toUpperCase():''+(v||0))
for(const id of readdirSync(I).sort()){const fs=[];at=new Map()
for(const l of readFileSync(`${I}/${id}/workbook.txt`,'utf8').split('\n')){const tab=l.indexOf('\t'),s=l.slice(tab+1)
if(tab<0)continue
const x={ref:l.slice(0,tab),c:l.charCodeAt(0)-64,r:parseInt(l.slice(1))}
if(s[0]=='=')x.a=parse(s.slice(1)),fs.push(x)
else x.v=s[0]=="'"?s.slice(1):s=='TRUE'||s=='FALSE'?s=='TRUE':/^-?\d+(\.\d+)?$/.test(s)?+s:s
at.set(x.r*32+x.c,x)}
// circular: reaches itself through the formula cells it names
for(const f of fs){const qs=rects(f.a,[]);f.d=fs.filter(g=>qs.some(q=>g.c>=q[1]&&g.c<=q[3]&&g.r>=q[2]&&g.r<=q[4]))}
circ=new Set(fs.filter(f=>{const seen=new Set(),todo=[...f.d]
for(let g;g=todo.pop();){if(g==f)return true;if(!seen.has(g))seen.add(g),todo.push(...g.d)}}))
mkdirSync(`${O}/${id}`,{recursive:true})
writeFileSync(`${O}/${id}/values.txt`,fs.map(f=>f.ref+'\t'+show(cell(f.c,f.r))+'\n').join(''))}
