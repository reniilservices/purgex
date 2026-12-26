// PurgeXFees against real Uniswap V2 contracts on a local chain. Run: node contracts/test/fees.test.js
const solc=require('solc'),fs=require('fs'),ganache=require('ganache'),{ethers}=require('ethers'),assert=require('assert');
const src={'F.sol':{content:fs.readFileSync(__dirname+'/../PurgeXFees.sol','utf8')},'T.sol':{content:`// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
contract T is ERC20("t","t"){uint public tax;constructor(uint x){tax=x;_mint(msg.sender,1e33);}function burn(uint a)external{_burn(msg.sender,a);}
function _update(address f,address t,uint v) internal override{uint c=f==address(0)||t==address(0)?0:v*tax/100;if(c>0)super._update(f,address(0),c);super._update(f,t,v-c);}}
interface IF{function swap(address,address[] calldata,uint,uint,bool,uint) external payable returns(uint);function split() external;}
contract Evil is ERC20("e","e"){address f;address[] p;address r;bool on;uint public blocked;constructor(){_mint(msg.sender,1e33);}function arm(address f_,address r_,address[] calldata p_) external{f=f_;r=r_;p=p_;on=true;}
function _update(address a,address b,uint v) internal override{if(on&&a!=address(0)){on=false;try IF(f).split(){}catch{blocked++;}try IF(f).swap(r,p,1,0,true,type(uint).max){}catch{blocked++;}on=true;}super._update(a,b,v);}}
contract NoPay{function go(address f,address r,address t,address[] calldata p,uint a) external{ERC20(t).approve(f,a);IF(f).swap(r,p,a,0,true,type(uint).max);}}`}};
const out=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources:src,settings:{evmVersion:'paris',optimizer:{enabled:true,runs:200},outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}}),{import:p=>({contents:fs.readFileSync(__dirname+'/../../node_modules/'+p,'utf8')})}));
(out.errors||[]).filter(e=>e.severity==='error').forEach(e=>{console.log(e.formattedMessage);process.exit(1)});
const C=(f,n)=>out.contracts[f][n],J=p=>require('@uniswap/'+p),Fa=J('v2-core/build/UniswapV2Factory.json'),Ro=J('v2-periphery/build/UniswapV2Router02.json'),We=J('v2-periphery/build/WETH9.json');
(async()=>{
const gp=ganache.provider({logging:{quiet:true},chain:{hardfork:'merge',allowUnlimitedContractSize:true},wallet:{totalAccounts:5,defaultBalance:1e9},miner:{blockGasLimit:30000000}}),pr=new ethers.BrowserProvider(gp,undefined,{cacheTimeout:-1});
const [O,U,RW,X]=await Promise.all([0,1,2,3].map(i=>pr.getSigner(i))),E=10n**18n,DL=9999999999n,M=2n**256n-1n,tx=async p=>(await p).wait(),ad=c=>c.getAddress();
const dep=async(abi,bc,...a)=>{const c=await new ethers.ContractFactory(abi,bc.startsWith('0x')?bc:'0x'+bc,O).deploy(...a);await c.waitForDeployment();return c},mk=(n,...a)=>dep(C('T.sol',n).abi,C('T.sol',n).evm.bytecode.object,...a);
const w=await dep(We.abi,We.bytecode),fa=await dep(Fa.abi,Fa.bytecode,O.address),ro=await dep(Ro.abi,Ro.bytecode,await ad(fa),await ad(w)),fb=await dep(Fa.abi,Fa.bytecode,O.address),rb=await dep(Ro.abi,Ro.bytecode,await ad(fb),await ad(w));
const P=await mk('T',0),A=await mk('T',0),B=await mk('T',0),J1=await mk('T',7),EV=await mk('Evil'),[p,a,b,j,ev,wa,ra,rba]=await Promise.all([P,A,B,J1,EV,w,ro,rb].map(ad));
for(const t of [P,A,B,J1,EV]){await tx(t.approve(ra,M));await tx(t.approve(rba,M));await tx(t.transfer(U.address,10n**30n));}
for(const r of [ro,rb])for(const [t,x,y] of [[p,88000000n,3000000n],[a,500000n,6000000n],[j,10n**9n,4000000n],[ev,10n**6n,10n**6n]])await tx(r.addLiquidityETH(t,x*E,0,0,O.address,DL,{value:y*E/(r===rb?3n:1n)}));
await tx(ro.addLiquidity(p,a,90000000n*E,500000n*E,0,0,O.address,DL));await tx(ro.addLiquidity(a,b,10n**6n*E,10n**6n*E,0,0,O.address,DL));
const f=await dep(C('F.sol','PurgeXFees').abi,C('F.sol','PurgeXFees').evm.bytecode.object,p,wa,[ra,rba,'0x'+'1'.repeat(40),'0x'+'2'.repeat(40)],RW.address,O.address),fz=await ad(f),fu=f.connect(U),G={gasLimit:3000000n}; // the test chain estimates refunds badly, so gas is fixed here
const T={[p]:P,[a]:A,[b]:B,[j]:J1,[ev]:EV,[wa]:w},bal=(t,x)=>T[t].balanceOf(x),bad=async(g,n)=>{let e=0;try{await tx(g())}catch{e=1}assert(e,'should fail: '+n)};
for(const t of [P,A,B,J1,EV])await tx(t.connect(U).approve(fz,M));
const quote=async(r,x,path)=>(await r.getAmountsOut(x,path)).at(-1);let n=0,seed=7;const rnd=k=>{seed=(seed*1103515245+12345)%2147483648;return seed%k};
// 1. random swaps: what arrives equals the exchange's own quote less exactly the fee, and nothing else stays behind
const paths=[[wa,p],[wa,a],[wa,a,p],[p,wa],[a,wa],[p,a],[a,p],[a,b],[b,a],[b,a,p],[b,a,wa],[a,wa,p],[p,wa,a]];
for(let k=0;k<160;k++){
 const path=paths[rnd(paths.length)],one=path.every((t,i)=>!i||[wa].includes(t)||[wa].includes(path[i-1])),r=one&&rnd(2)?rb:ro,rr=r===rb?rba:ra,junk=!!rnd(2),bps=junk?100n:30n,amt=BigInt(1+rnd(9000))*10n**BigInt(12+rnd(8));
 const inn=path[0],end=path.at(-1),core=t=>t===wa||t===p,first=core(inn)||!core(end),native=inn===wa,held={};for(const t in T)held[t]=await bal(t,fz);
 const fee=first?amt*bps/10000n:0n,q=await quote(r,amt-fee,path),cut=first?0n:q*bps/10000n,want=q-cut,v=native?{value:amt,...G}:{...G},e0=await pr.getBalance(U.address),b0=end===wa?0n:await bal(end,U.address),i0=native?0n:await bal(inn,U.address);
 if(want===0n)continue;
 await bad(()=>fu.swap(rr,path,amt,want+1n,junk,DL,v),'price floor');
 const e1=await pr.getBalance(U.address),rc=await tx(fu.swap(rr,path,native?0n:amt,want,junk,DL,v)),e2=await pr.getBalance(U.address);
 const got=end===wa?e2-e1+rc.gasUsed*rc.gasPrice:(await bal(end,U.address))-b0;assert.equal(got,want,'paid out');if(!native)assert.equal(i0-(await bal(inn,U.address)),amt,'taken');
 for(const t in T){const now=await bal(t,fz);assert.equal(now-held[t],first&&t===inn?fee:!first&&t===end?cut:0n,'kept '+t)}
 assert.equal(await pr.getBalance(fz),0n);n++}
console.log('random swaps exact:',n);
// 2. a junk token with a 7% transfer tax: taxed once, exactly as on the exchange itself
{const amt=12345n*E,s=await gp.request({method:'evm_snapshot',params:[]});await tx(J1.connect(U).approve(ra,M));let e0=await pr.getBalance(U.address),rc=await tx(ro.connect(U).swapExactTokensForETHSupportingFeeOnTransferTokens(amt,0,[j,wa],U.address,DL));const direct=(await pr.getBalance(U.address))-e0+rc.gasUsed*rc.gasPrice;await gp.request({method:'evm_revert',params:[s]});
 e0=await pr.getBalance(U.address);rc=await tx(fu.swap(ra,[j,wa],amt,0,true,DL,G));const ours=(await pr.getBalance(U.address))-e0+rc.gasUsed*rc.gasPrice;assert.equal(ours,direct-direct/100n,'taxed junk');console.log('taxed junk: direct less 1% exactly. gas',rc.gasUsed+'')}
// 3. refusals
await bad(()=>fu.swap(ra,[wa,p],0,0,false,1,{value:E}),'late');await bad(()=>fu.swap(U.address,[wa,p],0,0,false,DL,{value:E}),'unknown exchange');await bad(()=>fu.swap(ra,[a,p],E,0,false,DL,{value:1}),'PLS with a token');
await bad(()=>fu.swap(ra,[wa],0,0,false,DL,{value:E}),'short path');await bad(()=>fu.swap(ra,[wa,a,wa],0,0,false,DL,{value:E}),'circle');await bad(()=>fu.swap(rba,[a,b],E,0,false,DL),'no pool');await bad(()=>fu.swap(ra,[a,wa],0,0,false,DL),'zero');
await bad(()=>f.connect(X).swap(ra,[a,wa],E,0,false,DL),'no approval');await bad(()=>U.sendTransaction({to:fz,value:1n}),'stray PLS');
const np=await mk('NoPay');await tx(A.transfer(await ad(np),E));await bad(()=>np.go(fz,ra,a,[a,wa],E),'buyer that cannot take PLS');
// 4. a token that tries to call back in while it is being sold
await tx(EV.arm(fz,ra,[a,wa]));await tx(fu.swap(ra,[ev,wa],E,0,true,DL,G));assert((await EV.blocked())>0n);console.log('callback attempts blocked:',(await EV.blocked())+'');
// 5. fees to PRGX: owner only, only into PRGX, and split in half
await bad(()=>fu.buy(ra,[wa,p],E,0,DL),'stranger buys');const wf=await bal(wa,fz);await bad(()=>f.buy(ra,[wa,a],wf,0,DL),'not PRGX');await bad(()=>f.buy(ra,[wa,p],wf+1n,0,DL),'more than held');await bad(()=>f.buy(ra,[p,a],E,0,DL),'sell PRGX');
const qp=await quote(ro,wf,[wa,p]);await bad(()=>f.buy(ra,[wa,p],wf,qp+1n,DL),'floor');
const p0=await bal(p,fz),s0=await P.totalSupply(),r0=await bal(p,RW.address);await tx(f.buy(ra,[wa,p],wf,qp,DL,G));const all=p0+qp;assert.equal(s0-(await P.totalSupply()),all/2n);assert.equal((await bal(p,RW.address))-r0,all-all/2n);assert.equal(await bal(p,fz),0n);assert.equal(await bal(wa,fz),0n);
await bad(()=>fu.split(),'nothing to split');await tx(P.transfer(fz,101n));await tx(fu.split(G));assert.equal(await bal(p,fz),0n);
for(const t of [a,b]){const h=await bal(t,fz);if(h)await tx(f.buy(ra,t===b?[b,a,p]:[a,p],h,0,DL,G));assert.equal(await bal(t,fz),0n)}
// 6. nothing in the contract lets the owner take tokens or change terms
const names=f.interface.fragments.filter(x=>x.type==='function'&&!['view','pure'].includes(x.stateMutability)).map(x=>x.name).sort();assert.deepEqual(names,['acceptOwnership','buy','renounceOwnership','split','swap','transferOwnership']);
console.log('all fee tests passed');process.exit(0)})().catch(e=>{console.log('FAIL',e.stack.slice(0,900));process.exit(1)});
