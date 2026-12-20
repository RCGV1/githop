// Monthly USD. A planning estimate, never a billing cap.
const [visits=1e6,requests=8,ms=2,writes=6,reads=200,budget=25]=process.argv.slice(2).map(Number);
if(![visits,requests,ms,writes,reads,budget].every(n=>Number.isFinite(n)&&n>=0))throw Error("Expected nonnegative numbers");
const over=(n,included,usd)=>Math.max(0,n-included)*usd/1e6;
const total=5+over(visits*requests,1e7,.30)+over(visits*requests*ms,3e7,.02)+over(visits*writes,5e7,1)+over(visits*reads,25e9,.001);
console.log({visits,requests,ms,writes,reads,estimatedUSD:total.toFixed(2),budget});
if(total>budget)process.exitCode=2;
