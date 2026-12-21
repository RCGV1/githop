// All designs share the same 1200 × 630 coordinate system. Render at 2× for PNG.
export function paintCard(canvas, names, count, portraits, guess, width, design) {
  canvas.width = width;
  canvas.height = Math.round(width * 630 / 1200);
  const c = canvas.getContext("2d");
  c.scale(width / 1200, width / 1200);
  c.imageSmoothingQuality = "high";
  const first = names[0], last = names.at(-1);
  const route = guess ? [first, last] : names;
  const number = guess ? "?" : String(count);
  const unit = !guess && count === 1 ? "HOP" : "HOPS";
  const rect = (x,y,w,h,fill) => { c.fillStyle = fill; c.fillRect(x,y,w,h); };
  function circle(x,y,r,fill) {
    c.beginPath(); c.arc(x,y,r,0,Math.PI*2);
    c.fillStyle = fill; c.fill();
  }
  function label(str,x,y,size,color,max,align="left",weight=800,font="DM") {
    c.font = weight+" "+size+"px "+font;
    const length = c.measureText(str).width;
    if (length > max) c.font = weight+" "+Math.floor(size*max/length)+"px "+font;
    c.textAlign = align; c.fillStyle = color; c.fillText(str,x,y);
  }
  function face(name,x,y,r,border) {
    circle(x,y,r+6,border);
    circle(x,y,r,"#293346");
    const img = portraits.get(name);
    if (!img) return label(name[0].toUpperCase(),x,y+r*.35,r,"white",2*r,"center");
    c.save(); c.clip();
    c.drawImage(img,x-r,y-r,r*2,r*2);
    c.restore();
  }
  function seed(s) {
    let n=37;
    for (const char of s) n=(n*31+char.charCodeAt(0))>>>0;
    return () => (n=(Math.imul(1664525,n)+1013904223)>>>0)/4294967296;
  }
  const random = seed(first.toLowerCase()+"/"+last.toLowerCase());
  if (design === "Ticket") {
    const blue="#192bba", cream="#fff5dd", black="#171b31", orange="#ff693b";
    rect(0,0,1200,630,blue);
    c.beginPath(); c.roundRect(44,42,1112,546,24); c.fillStyle=cream; c.fill();
    rect(44,148,1112,5,blue);
    label("GitHop",84,120,61,blue,320);
    label("GITHOP.APP  /  SINGLE TRIP",812,112,25,blue,429,"right",700,"monospace");
    for (let y=46;y<584;y+=24) rect(858,y,4,13,blue);
    for(const y of [42,588]) circle(860,y,23,blue);
    for(const [name,y,tag] of [[first,258,"FROM"],[last,452,"TO"]]) {
      face(name,159,y,65,blue);
      label(tag,263,y-20,24,blue,250,"left",700,"monospace");
      label("@"+name,260,y+49,62,black,552);
    }
    rect(90,352,718,2,"#c3bfbb");
    c.strokeStyle=blue; c.lineWidth=8; c.beginPath();
    c.moveTo(989,72);c.lineTo(989,120);c.moveTo(989,108);c.bezierCurveTo(989,87,1026,106,1026,72);c.stroke();
    for(const [x,y] of [[989,72],[989,120],[1026,72]]) circle(x,y,10,blue);
    label(number,1006,351,211,blue,206,"center",900);
    label(unit,1006,412,53,blue,207,"center");
    rect(897,452,218,8,orange);
    for(let x=898;x<1110;) {
      const w=2+Math.floor(random()*7);
      rect(x,484,w,65,black); x+=w+2+Math.floor(random()*5);
    }
  } else {
    const ink="#101419", lime="#ceff3e";
    rect(0,0,1200,630,ink);
    label("GitHop",57,88,53,"white",310);
    label("GITHOP.APP  /  CONNECTION MAP",1140,81,23,lime,560,"right",600,"monospace");
    rect(58,121,1084,2,"#424a4d");
    label(guess?"How many hops?":number+" "+unit.toLowerCase(),48,281,146,lime,1090);
    const n=route.length;
    const stops=route.map((name,i)=>[name,n===1?600:130+940*i/(n-1),i%2?446:397]);
    c.lineCap="round"; c.lineJoin="round";c.lineWidth=18;c.strokeStyle=lime;
    c.beginPath();
    stops.forEach(([,x,y],i)=>{
      if(!i)return c.moveTo(x,y);
      const [,px,py]=stops[i-1],mx=(px+x)/2;
      c.lineTo(mx-27,py);c.lineTo(mx+27,y);c.lineTo(x,y);
    });
    c.stroke();
    stops.forEach(([name,x,y])=>face(name,x,y,55,lime));
    label("@"+first,58,580,45,"white",510);
    if(count) label("@"+last,1142,580,45,"white",510,"right");
  }
}
