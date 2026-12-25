const solc=require('solc'),fs=require('fs'),ganache=require('ganache'),{ethers}=require('ethers'),assert=require('assert');
const src={'PurgeXRewards.sol':{content:fs.readFileSync(__dirname+'/../PurgeXRewards.sol','utf8')},'T.sol':{content:'// SPDX-License-Identifier: MIT\npragma solidity 0.8.24;import "@openzeppelin/contracts/token/ERC20/ERC20.sol";contract T is ERC20("t","t"){constructor(){_mint(msg.sender,1e33);}}'}};
const out=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources:src,settings:{evmVersion:'paris',optimizer:{enabled:true,runs:200},outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}}),{import:p=>({contents:fs.readFileSync(__dirname+'/../../node_modules/'+p,'utf8')})}));
(out.errors||[]).forEach(e=>console.log(e.severity,e.formattedMessage));
const R=out.contracts['PurgeXRewards.sol'].PurgeXRewards,T=out.contracts['T.sol'].T;fs.writeFileSync(__dirname+'/out.json',JSON.stringify({abi:R.abi,bytecode:'0x'+R.evm.bytecode.object}));
(async()=>{const gp=ganache.provider({logging:{quiet:true},chain:{hardfork:'merge'},wallet:{totalAccounts:7}});const pr=new ethers.BrowserProvider(gp,undefined,{cacheTimeout:-1});pr.pollingInterval=5;
const S=await Promise.all([0,1,2,3,4,5,6].map(i=>pr.getSigner(i)));pr.estimateGas=async()=>4000000n;const O=S[0],U=S.slice(1,6),X=S[6];const E=10n**18n;
const tx=async p=>{const L=new Error().stack.split('\n')[2];try{const t=await p;global.last=[L,t.hash];return await t.wait()}catch(e){global.at=L;if(e.receipt){const d=await gp.request({method:'debug_traceTransaction',params:[e.receipt.hash,{}]}).catch(()=>null);const l=d&&d.structLogs.at(-1);global.op=l&&[l.op,l.gas,d.returnValue]}throw e}};const bad=async(p,n)=>{let ok=false;try{await tx(p())}catch(e){ok=true}assert(ok,'should fail: '+n)};
const warp=async s=>{await gp.request({method:'evm_increaseTime',params:[s]});await gp.request({method:'evm_mine',params:[]})};
const dep=async(A,...a)=>{const c=await new ethers.ContractFactory(A.abi,'0x'+A.evm.bytecode.object,O).deploy(...a);await c.waitForDeployment();return c};
let seed=7;const rnd=n=>{seed=(seed*1103515245+12345)%2147483648;return seed%n};
for(const same of [false,true]){
 const P=await dep(T),L=same?P:await dep(T);const f=await dep(R,await L.getAddress(),await P.getAddress(),O.address);const A=await f.getAddress();
 for(const u of U){await tx(L.transfer(u.address,1000000n*E));await tx(L.connect(u).approve(A,2n**256n-1n))}await tx(P.approve(A,2n**256n-1n));
 // access and limits
 await bad(()=>f.connect(X).fund(E,864000),'stranger funds');await bad(()=>f.fund(E,3600),'short');await bad(()=>f.fund(E,86400*400),'long');
 await tx(f.fund(9000000n*E,90*86400));const fin0=await f.periodFinish();
 await warp(5*86400);assert(await f.earned(U[0].address)==0n); // nobody staked: clock is held
 await tx(f.connect(U[0]).stake(1000n*E));const left=(await f.periodFinish())-BigInt((await pr.getBlock('latest')).timestamp);assert(left==90n*86400n,'held clock '+left);
 await bad(()=>f.fund(1n,300*86400),'slow rewards');await bad(async()=>f.rescue(await L.getAddress(),1n),'take stakes');await bad(async()=>f.rescue(await P.getAddress(),1n),'take rewards');await bad(()=>f.connect(X).withdraw(1n),'withdraw none');await bad(()=>f.connect(U[0]).withdraw(1001n*E),'withdraw too much');
 const D=await dep(T);await tx(D.transfer(A,5n));await tx(f.rescue(await D.getAddress(),5n));
 // fairness: two equal stakers share equally
 await tx(f.connect(U[1]).stake(1000n*E));const a0=await f.earned(U[0].address),b0=await f.earned(U[1].address);await warp(10*86400);
 const da=(await f.earned(U[0].address))-a0,db=(await f.earned(U[1].address))-b0;const diff=da>db?da-db:db-da;assert(diff<=2n,'fair');assert(da>499000n*E&&da<501000n*E,'rate '+da);
 // random use, checking solvency after every step
 const inv=async()=>{const now=BigInt((await pr.getBlock('latest')).timestamp),fin=await f.periodFinish(),ts=await f.totalSupply();let owed=0n,st=0n;for(const u of U){owed+=await f.earned(u.address);st+=await f.balanceOf(u.address)}assert(st==ts,'stake sum');
  const idle=ts==0n?fin-(await f.lastUpdateTime()):(fin>now?fin-now:0n);const rem=(idle>0n?idle:0n)*await f.rewardRate();const held=await P.balanceOf(A);assert(held>=owed+rem+(same?ts:0n),`solvent ${held} ${owed} ${rem} ${ts}`);if(!same)assert(await L.balanceOf(A)==ts)};
 let n=0;for(let i=0;i<260;i++){const u=U[rnd(5)],c=f.connect(u),b=await f.balanceOf(u.address),k=rnd(12);
  if(k<4)await tx(c.stake(BigInt(rnd(5000)+1)*E/BigInt(rnd(3)*999+1)));else if(k<7&&b>0n)await tx(c.withdraw(rnd(3)?b*BigInt(rnd(99)+1)/100n||1n:b));else if(k<9)await tx(c.getReward());else if(k==9&&b>0n)await tx(c.exit());else if(k==10)await warp(rnd(86400*6));
  else if(k==11){try{await tx(f.fund(BigInt(rnd(900000)+1)*E,86400*(7+rnd(80))))}catch{}}await inv();n++}
 // everyone can always leave with everything
 await warp(400*86400);for(const u of U){if(await f.balanceOf(u.address)>0n)await tx(f.connect(u).exit());else await tx(f.connect(u).getReward());assert(await f.balanceOf(u.address)==0n&&await f.earned(u.address)==0n)}
 assert(await f.totalSupply()==0n);await tx(f.transferOwnership(X.address));assert(await f.owner()==O.address);await tx(f.connect(X).acceptOwnership());assert(await f.owner()==X.address);
 console.log(same?'PRGX for PRGX':'pool share for PRGX','ok,',n,'random steps; dust left',ethers.formatEther(await P.balanceOf(A)))}
process.exit(0)})().catch(e=>{console.log('AT',global.at,global.op);console.log('FAIL',e.stack.split('\n').filter(l=>/test.js|Error/.test(l)).join('|').slice(0,900),e.data,e.transaction&&e.transaction.data);process.exit(1)});
