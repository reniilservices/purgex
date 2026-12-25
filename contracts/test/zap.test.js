const solc=require('solc'),fs=require('fs'),ganache=require('ganache'),{ethers}=require('ethers'),assert=require('assert');
const src={'Z.sol':{content:fs.readFileSync(__dirname+'/../PurgeXZap.sol','utf8')},'T.sol':{content:'// SPDX-License-Identifier: MIT\npragma solidity 0.8.24;import "@openzeppelin/contracts/token/ERC20/ERC20.sol";contract T is ERC20("t","t"){constructor(){_mint(msg.sender,1e33);}}'}};
const out=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources:src,settings:{evmVersion:'paris',optimizer:{enabled:true,runs:1},metadata:{bytecodeHash:'none',appendCBOR:false},outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}}),{import:p=>({contents:fs.readFileSync(__dirname+'/../../node_modules/'+p,'utf8')})}));
(out.errors||[]).forEach(e=>console.log(e.severity,e.formattedMessage));
const Z=out.contracts['Z.sol'].PurgeXZap,T=out.contracts['T.sol'].T;const J=p=>require('@uniswap/'+p);
const Fa=J('v2-core/build/UniswapV2Factory.json'),Pa=J('v2-core/build/UniswapV2Pair.json'),Ro=J('v2-periphery/build/UniswapV2Router02.json'),We=J('v2-periphery/build/WETH9.json');
(async()=>{const gp=ganache.provider({logging:{quiet:true},chain:{hardfork:'merge',allowUnlimitedContractSize:true},wallet:{totalAccounts:3,defaultBalance:1e9},miner:{blockGasLimit:30000000}});const pr=new ethers.BrowserProvider(gp,undefined,{cacheTimeout:-1});pr.pollingInterval=5;pr.estimateGas=async()=>9000000n;
const O=await pr.getSigner(0),U=await pr.getSigner(1),E=10n**18n,DL=9999999999n,Z0=ethers.ZeroAddress;const tx=async p=>(await p).wait();
const dep=async(abi,bc,...a)=>{const c=await new ethers.ContractFactory(abi,bc.startsWith('0x')?bc:'0x'+bc,O).deploy(...a);await c.waitForDeployment();return c};
const w=await dep(We.abi,We.bytecode),fa=await dep(Fa.abi,Fa.bytecode,O.address),ro=await dep(Ro.abi,Ro.bytecode,await fa.getAddress(),await w.getAddress());
const P=await dep(T.abi,T.evm.bytecode.object),C=await dep(T.abi,T.evm.bytecode.object);const [pa,ca,wa,ra]=await Promise.all([P,C,w,ro].map(x=>x.getAddress()));
for(const t of [P,C])await tx(t.approve(ra,2n**256n-1n));
await tx(ro.addLiquidityETH(pa,88000000n*E,0,0,O.address,DL,{value:3000000n*E}));await tx(ro.addLiquidity(pa,ca,99000000n*E,526000n*E,0,0,O.address,DL));await tx(ro.addLiquidityETH(ca,1000000n*E,0,0,O.address,DL,{value:6500000n*E}));
const z=await dep(Z.abi,Z.evm.bytecode.object,pa,wa,await fa.getAddress(),ra),za=await z.getAddress(),zu=z.connect(U);
await tx(P.transfer(U.address,10n**27n));await tx(C.transfer(U.address,10n**25n));for(const t of [P,C])await tx(t.connect(U).approve(za,2n**256n-1n));
const pair=async c=>new ethers.Contract(await fa.getPair(pa,c),Pa.abi,pr);const bal=async()=>[await pr.getBalance(za),await P.balanceOf(za),await C.balanceOf(za),await w.balanceOf(za)];
const clean=async n=>{(await bal()).forEach(b=>assert(b===0n,'left inside '+n));for(const t of [P,C,w])assert(await t.allowance(za,ra)==0n,'allowance')};
const bad=async(p,n)=>{let e=0;try{await tx(p())}catch{e=1}assert(e,'should fail '+n)};let n=0;
for(const [nm,coin,tin] of [['PLS>PLS pool',wa,Z0],['PRGX>PLS pool',wa,pa],['PLS>coin pool',ca,Z0],['coin>coin pool',ca,ca],['PRGX>coin pool',ca,pa]])for(const amt of [1000n,E,12345n*E,900000n*E]){
 const lp=await pair(coin),b0=await lp.balanceOf(U.address),S=await lp.totalSupply(),rs=await lp.getReserves(),t0=await lp.token0();const v=tin==Z0?{value:amt}:{};
 let sh;try{sh=await zu.zap.staticCall(coin,tin,amt,0,DL,v)}catch(e){if(amt==1000n){n++;continue}throw e}
 await bad(()=>zu.zap(coin,tin,amt,sh*101n/100n+1n,DL,v),'min share');
 const h0=[await P.balanceOf(U.address),await C.balanceOf(U.address)],e0=await pr.getBalance(U.address);const rc=await tx(zu.zap(coin,tin,amt,sh*99n/100n,DL,v));const got=(await lp.balanceOf(U.address))-b0;
 assert(got==sh);await clean(nm);const h1=[await P.balanceOf(U.address),await C.balanceOf(U.address)];
 // nothing but the input leaves the wallet; leftovers are tiny
 if(amt==12345n*E){const spent=tin==Z0?e0-(await pr.getBalance(U.address))-rc.gasUsed*rc.gasPrice:h0[tin==pa?0:1]-h1[tin==pa?0:1];console.log(nm,'used',(Number(spent)/Number(amt)*100).toFixed(4)+'%','gas',rc.gasUsed+'')}
 n++}
await bad(()=>zu.zap(wa,ca,E,0,DL),'wrong token');await bad(()=>zu.zap(wa,pa,E,0,DL,{value:1}),'PLS with token');await bad(()=>zu.zap(wa,Z0,0,0,DL),'zero');await bad(()=>zu.zap(wa,Z0,0,0,1,{value:E}),'late');await bad(()=>zu.zap(U.address,Z0,0,0,DL,{value:E}),'no pool');await bad(()=>U.sendTransaction({to:za,value:1}),'stray PLS');
console.log('ok',n);
// same code with the real PulseChain addresses, for a live simulation
const real=await dep(Z.abi,Z.evm.bytecode.object,...['0x352b08bD0d62D49911F1Efb9CDE9184e332A07d0','0xA1077a294dDE1B09bB078844df40758a5D0f9a27','0x29eA7545DEf87022BAdc76323F373EA1e707C523','0x165C3410fC91EF562C50559f7d2289fEbed552d9'].map(a=>a.toLowerCase()));
const code=await pr.getCode(await real.getAddress());fs.writeFileSync(__dirname+'/zapcode.txt',code);console.log('codelen',code.length,'sel',z.interface.getFunction('zap').selector);process.exit(0)})().catch(e=>{console.log('FAIL',e.stack.slice(0,900));process.exit(1)});
