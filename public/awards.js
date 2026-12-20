export function connectorAward(hits) {
  if (!Number.isSafeInteger(hits) || hits < 100) return null;
  return {earned:true,
  title:"The Connector", detail:"100+ community path appearances", color:"#ffcb63", symbol:"100"
  };
}
export function awards({total, three, six, linux, bridge}) {
  return [
    {title:"Small World", earned:three>=10, color:"#a6f2ad", symbol:"3",
      detail:"10 legends within three hops", progress:three+" of 10"},
    {title:"The Bridge", earned:bridge, color:"#89caff", symbol:"↔",
      detail:"Links two otherwise separate groups of collaborators", progress:"Two groups needed"},
    {title:"Kernel Neighbor", earned:linux>0 && linux<=2, color:"#ffad94", symbol:"2",
      detail:"Within two hops of Linus Torvalds", progress:linux?linux+" hops":"No route"},
    {title:"Six Degrees", earned:total>0 && total===six, color:"#c7b2ff", symbol:"6",
      detail:"All featured peers within six hops", progress:six+" of "+total}
  ];
}
export function showCollection(dialog, login, items) {
  dialog('<section class="collection"><h2>Achievements</h2><p></p><div id="badges"></div>' +
    '<p class="fine">Based on the public activity in this search. The Bridge requires two groups of at least two people connected by work, excluding follows and organizations.</p></section>');
  document.querySelector(".collection p").textContent="@"+login+" · "+items.filter(x=>x.earned).length+" of "+items.length+" network awards";
  for(const item of items){
    const row=document.createElement("button");
    row.className="badgeRow";
    row.disabled=!item.earned;
    row.innerHTML="<i></i><span><b></b><small></small></span><strong></strong>";
    row.firstChild.textContent=item.symbol;
    if(!row.disabled)row.firstChild.style.background=item.color;
    row.querySelector("b").textContent=item.title;
    row.querySelector("small").textContent=item.detail;
    row.lastChild.textContent=item.earned?"Share →":item.progress;
    row.onclick=()=>showAward(dialog,login,item,()=>showCollection(dialog,login,items));
    document.getElementById("badges").append(row);
  }
}

export function showAward(dialog, login, item, back) {
  dialog('<div class="shareSheet"><h2>Share award</h2><canvas id="preview" width="1200" height="630" role="img"></canvas>'+
    '<div class="shareRow"><a class="primary" id="awardSave">Save PNG</a>'+
    (window.ClipboardItem && navigator.clipboard?.write?'<button class="outline" id="awardCopy">Copy image</button>':"")+
    '</div>'+(back?'<button id="collectionBack" class="guide">All achievements</button>':"")+'</div>');
  const preview=document.getElementById("preview");
  const canvas=document.createElement("canvas");
  canvas.width=2400;
  canvas.height=1260;
  preview.setAttribute("aria-label","@"+login+" · "+item.title+" · "+item.detail);
  const c=canvas.getContext("2d");
  c.scale(2,2);
  const black="#141620";
  c.fillStyle=black;c.fillRect(0,0,1200,630);
  c.fillStyle=item.color;
  c.beginPath();
  for(let i=0;i<64;i++){
    const angle=i*Math.PI/32,r=i%2?158:177;
    c.lineTo(955+Math.cos(angle)*r,315+Math.sin(angle)*r);
  }
  c.closePath();c.fill();
  c.strokeStyle=black;c.lineWidth=4;
  c.beginPath();c.arc(955,315,139,0,Math.PI*2);c.stroke();
  function text(value,x,y,size,width,color,align="left") {
    c.fillStyle=color;c.textAlign=align;c.font="800 "+size+"px DM";
    const measured=c.measureText(value).width;
    if(measured>width)c.font="800 "+Math.floor(size*width/measured)+"px DM";
    c.fillText(value,x,y);
  }
  text("GitHop   /   ACHIEVEMENT",60,86,34,700,item.color);
  text("@"+login,60,228,46,660,"white");
  text(item.title,54,348,104,694,item.color);
  text(item.symbol,955,353,112,218,black,"center");
  c.fillStyle=item.color;c.fillRect(60,456,668,4);
  text(item.detail,60,558,40,1080,"white");
  const redraw=()=>{
    preview.width=Math.max(1,Math.round(preview.clientWidth*Math.max(2,devicePixelRatio)));
    preview.height=Math.round(preview.width*630/1200);
    const ctx=preview.getContext("2d");
    ctx.imageSmoothingQuality="high";
    ctx.drawImage(canvas,0,0,preview.width,preview.height);
  };
  redraw();
  const resize=new ResizeObserver(redraw);
  resize.observe(preview);
  document.getElementById("modal").addEventListener("close",()=>resize.disconnect(),{once:true});
  const save=document.getElementById("awardSave");
  save.href=canvas.toDataURL();save.download="GitHop-"+login+"-"+item.title.replaceAll(" ","-")+".png";
  const copy=document.getElementById("awardCopy");
  if(copy)copy.onclick=async()=>{
    try{
      const png=new Promise(resolve=>canvas.toBlob(resolve));
      await navigator.clipboard.write([new ClipboardItem({"image/png":png})]);
      copy.textContent="Copied ✓";
    } catch {copy.textContent="Use Save PNG";}
  };
  if(back)document.getElementById("collectionBack").onclick=back;
}
