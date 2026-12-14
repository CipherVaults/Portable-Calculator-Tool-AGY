import test from "node:test";
import assert from "node:assert/strict";
import { paintTraceLabels, paintCurveLabels, paintPlotTicks } from "../web/src/tools/trace-labels.js";

// Record actual drawing commands. Independent geometry checks below never call a layout helper.
const dark = {bg:"#000", textMuted:"#aaa", textPrimary:"#fff", curves:["gold","skyblue"], fontMono:"monospace"};
const light = {bg:"#fafbfd", textMuted:"#515a67", textPrimary:"#1f2937", curves:["blue","red"], fontMono:"monospace"};
const pin = (x,y,label="("+x+", "+y+")",color=0)=>({point:[x,y],label,color});
function render({pins,width=277,height=125,active=null,formulas=null,readout=null,ticks=[],palette=dark,textSize=9,px=x=>x,py=y=>y}){
  const labels=[],marks=[],leaders=[],stack=[];
  let path;
  const ctx={
    font:"test",direction:"rtl",textAlign:"start",textBaseline:"alphabetic",strokeStyle:"green",fillStyle:"green",lineWidth:3,
    save(){stack.push({...this})},
    restore(){Object.assign(this,stack.pop())},
    beginPath(){path={}},
    moveTo(x,y){path.start=[x,y]},
    lineTo(x,y){path.end=[x,y]},
    roundRect(x,y,w,h,r){path={x,y,w,h,r}},
    arc(x,y,r){path={mark:true,x,y,r}},
    stroke(){if(path.start)leaders.push({...path,stroke:this.strokeStyle})},
    fill(){path.fill=this.fillStyle;if(path.mark) marks.push({...path,stroke:this.strokeStyle})},
    measureText(s){return {width:s.length*parseFloat(this.font)*.625}},
    fillText(text,cx,cy){
      assert.equal(this.textAlign,"center");assert.equal(this.textBaseline,"middle");assert.equal(this.direction,"ltr");
      assert.equal(path.fill,palette.bg);assert.equal(this.fillStyle,palette.textPrimary);
      assert.equal(cy,path.y+path.h/2);
      const w=this.measureText(text).width;
      assert(path.h>=parseFloat(this.font)+3);
      if (path.text===undefined) {
        path.text="";
        path.startX=cx-w/2;
        labels.push(path);
      } else assert(Math.abs(path.endX - (cx-w/2)) < 1e-9, "draw runs in reading order");
      path.endX=cx+w/2;
      path.text+=text;
    },
  };
  const before={...ctx};
  const options={pins,active,formulas,readout,ticks,palette,width,height,px,py,textSize};
  const snapshot=JSON.stringify(options);
  paintTraceLabels(ctx,options);
  assert.deepEqual(ctx,before); assert.equal(stack.length,0); assert.equal(snapshot,JSON.stringify(options));
  const points=pins.map(p=>p.point).concat(active?[active]:[]).map(([x,y])=>[px(x),py(y)]);
  const reserved=[readout,formulas,...ticks].filter(Boolean).map(r=>[r.x,r.y,r.x+r.width,r.y+r.height]);
  for(const box of labels) {
    const {x,y,w,h}=box;
    assert(Math.abs((box.startX+box.endX)/2 - (x+w/2)) < 1e-9, "center the entire label");
    assert(box.startX >= x+2 && box.endX <= x+w-2);
    assert(pins.some(p => p.label === box.text));
    assert(x>=1&&y>=1&&x+w<width&&y+h<height,JSON.stringify(box));
    for(const [l,t,r,b] of reserved) assert(x+w<l || y+h<t || x>r || y>b,"text over reserved area or earlier label");
    for(const [cx,cy] of points) {
      if(!Number.isFinite(cx)||!Number.isFinite(cy)||cx<0||cy<0||cx>width||cy>height)continue;
      assert(Math.hypot(Math.max(x-cx,0,cx-x-w),Math.max(y-cy,0,cy-y-h))>=4,"text over a point");
    }
    reserved.push([x,y,x+w,y+h]);
  }
  assert.equal(leaders.length,labels.length);
  for(const [i,leader] of leaders.entries()){
    const [x,y]=leader.end,b=labels[i];
    assert(x>=b.x && x<=b.x+b.w && y>=b.y && y<=b.y+b.h);
    assert.equal(leader.stroke,palette.textMuted);
  }
  for(const mark of marks)assert.equal(mark.stroke,palette.bg);
  return {labels,marks,leaders};
}

const settings=(width,height,textSize=9)=>({width,height,textSize,px:x=>(x+2.8)*width/5.6,py:y=>(1.2-y)*height/2.4,
  formulas:width<400?{x:4,y:0,width:width*.56,height:(textSize+2)*2+2}:null,
  readout:{x:width*.02,y:height-18,width:104,height:16}});
const cubic=x=>pin(x,x*x*x-x,"("+x+", "+Number((x*x*x-x).toPrecision(7))+")");
test("three actual trace positions on LCD, narrow phone, companion, and export",()=>{
  for(const [width,height,size] of [[277,125,8.65],[297,134,9.3],[314,351,12],[825,328,12],[960,540,12]]){
    for(const palette of [light,dark]) {
      const pins=[-.5,-.25,0].map(cubic);
      const a=render({...settings(width,height,size),pins,active:[.3,-.273],palette});
      assert.equal(a.marks.length,3);
      assert.equal(a.labels.length,3,width+" "+JSON.stringify(a.labels));
    }
  }
});
test("new isolated point leaves earlier boxes stable",()=>{
  const pins=[pin(60,60),pin(180,95)];
  const before=render({pins});
  const after=render({pins:[...pins,pin(266,20)]});
  assert.deepEqual(after.labels.slice(0,2),before.labels);
  assert.equal(after.labels.length,3);
});
test("four corners, finite bounds, invalid and off-screen points",()=>{
  const pins=[pin(0,0),pin(277,0),pin(0,125),pin(277,125),pin(-1,25),pin(278,44),pin(50,-2),pin(25,126),pin(NaN,3),pin(1,Infinity)];
  const a=render({pins});
  assert.equal(a.marks.length,4);assert.equal(a.labels.length,4);
  assert.deepEqual(a.marks.map(p=>[p.x,p.y]),pins.slice(0,4).map(p=>p.point));
  assert.equal(render({pins:[]}).marks.length,0);
  assert.equal(render({width:0,pins}).marks.length,0);
});
test("crowding, very long coordinates and tiny areas never crop labels",()=>{
  const pins=Array.from({length:12},(_,i)=>pin(i+7,15+i,"(−0.12345, −0.23456)",i%2));
  const a=render({pins,width:112,height:30});
  assert.equal(a.labels.length,0);assert.equal(a.marks.length,12);
  assert.equal(a.marks[1].fill,dark.curves[1]);
  const b=render({pins:[pin(3,4)],width:12,height:10});
  assert.equal(b.labels.length,0);assert.equal(b.marks.length,1);
});
test("nearby active cursor does not erase an earlier pin label on an otherwise empty screen",()=>{
  for (let i=0;i<=25;i++) {
    const result=render({pins:[pin(130,70)],active:[130+i,70]});
    assert.equal(result.labels.length,1,"active distance "+i);
  }
});
test("RTL digits use an LTR coordinate pair and the active dot and two reserves stay unobscured",()=>{
  const a=render({pins:[pin(22,118,"(−٢٫٦٦، −١٫٠٣٢)",1),pin(122,36),pin(260,114)],active:[90,99],formulas:{x:4,y:3,width:150,height:23},readout:{x:160,y:104,width:70,height:19}});
  assert.equal(a.labels.length,3);
  assert.equal(a.labels[0].text,"(−٢٫٦٦، −١٫٠٣٢)");
});
test("deterministic sweep across sizes, pin density, and reserved areas",()=>{
  let seed=17;
  const uniform=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(let scene=0;scene<160;scene++){
    const width=100+Math.floor(uniform()*800),height=45+Math.floor(uniform()*360),textSize=7+uniform()*5;
    const options={...settings(width,height,textSize),pins:Array.from({length:1+scene%16},()=>cubic(Number((uniform()*2.6-1.3).toFixed(3)))),active:[0,0]};
    assert.deepEqual(render(options),render(options));
  }
});

// Walk the resulting text boxes with an independent line/rectangle test.
// Clipping only the points inside the viewport would miss long diagonal lines.
const labelInk = { ...dark, fontUi:"sans-serif" };
function crossesBox([[x0,y0],[x1,y1]], {x,y,width,height}) {
  let lo = 0, hi = 1;
  for (const [at,delta,edge,size] of [[x0,x1-x0,x,width],[y0,y1-y0,y,height]]) {
    if (!delta) {
      if (at < edge || at > edge+size) return false;
    } else {
      const a = (edge-at)/delta, b = (edge+size-at)/delta;
      lo = Math.max(lo, Math.min(a,b));
      hi = Math.min(hi, Math.max(a,b));
    }
  }
  return lo <= hi;
}
function markPlot({width=316, height=142, paths=[], ticks=[], avoid=[], formulas=["y₁  x²−4"]} = {}) {
  const boxes=[], stack=[];
  const ctx = {
    font:"10px sans-serif", direction:"rtl", textBaseline:"alphabetic", textAlign:"center",
    save(){ stack.push({...this}); },
    restore(){ Object.assign(this,stack.pop()); },
    measureText(s){ return {width:Array.from(s).length * Number(this.font.match(/([.0-9]+)px/)[1]) * .59}; },
    strokeText(){},
    fillText(text,x,y,maxWidth){
      assert.equal(maxWidth,undefined,"no horizontal stretching");
      assert.equal(this.direction,"ltr");
      assert.equal(this.textBaseline,"middle");
      const h = Number(this.font.match(/([.0-9]+)px/)[1]);
      boxes.push({text,x,y:y-h/2,width:this.measureText(text).width,height:h});
    }
  };
  const scene = { width, height, textSize:9, px:x=>x, py:y=>height/2-y, avoid:avoid.slice(),
    paths:paths.map(line=>line.map(([x,y])=>[x,height/2-y])), palette:labelInk };
  paintPlotTicks(ctx,scene,ticks);
  const area = paintCurveLabels(ctx,scene,formulas.map(text=>({text,color:"gold"})));
  assert.equal(stack.length,0);
  assert.equal(ctx.direction,"rtl");
  assert.equal(ctx.textBaseline,"alphabetic");
  for (let i=0; i<boxes.length; i++) {
    const box=boxes[i];
    assert(box.x>=0 && box.y>=0 && box.x+box.width<=width && box.y+box.height<=height, JSON.stringify(box));
    for (const r of [...avoid,...boxes.slice(0,i)]) {
      assert(box.x+box.width<=r.x || box.x>=r.x+r.width || box.y+box.height<=r.y || box.y>=r.y+r.height);
    }
    for (const line of paths) for (let j=1; j<line.length;j++) {
      assert(!crossesBox([line[j-1],line[j]],box),JSON.stringify([box,line[j-1],line[j]]));
    }
  }
  return {area,boxes};
}
test("the lesson parabola retains both root ticks, the two edge values and its formula", () => {
  const width=316,height=142;
  const path=Array.from({length:641},(_,i)=>{
    const x=-3+6*i/640;
    return [width*(x+3)/6,height*(9-x*x)/10];
  });
  const ticks=[-3,-2,-1,1,2,3].map(x=>({text:String(x),horizontal:true,at:(x+3)*width/6}));
  const {boxes,area}=markPlot({width,height,paths:[path],ticks});
  assert.deepEqual(boxes.map(b=>b.text),[...ticks.map(t=>t.text),"y₁  x²−4"]);
  assert(area.x>5);
  assert(boxes[1].x+boxes[1].width < ticks[1].at);
  assert(boxes[4].x>ticks[4].at);
});
test("a segment can cross a legend without either endpoint on screen", () => {
  const {area,boxes}=markPlot({paths:[[[-100,-90],[500,360]]],avoid:[{x:0,y:0,width:80,height:25}]});
  assert(area.x>80);
  assert.equal(boxes.length,1);
});
test("long formulas end with an ellipsis and dense graphs keep their data visible", () => {
  const text="y₂  sin(x)+".repeat(24);
  const a=markPlot({width:220,height:94,formulas:[text,"y₃  x/2"]});
  assert(a.boxes[0].text.endsWith("…"));
  const dense=Array.from({length:30},(_,i)=>[[i*10,-1],[i*10,140]]);
  assert.equal(markPlot({width:240,height:120,paths:dense}).boxes.length,0);
  assert.equal(markPlot({width:80,height:18,formulas:["y₁","y₂"]}).area,null);
});
test("stable x and y labels stay inside the plot and away from crossings, pins and output", () => {
  let seed=3687, shown=0;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for (let trial=0;trial<260;trial++) {
    const width=95+random()*810, height=55+random()*320;
    const paths=Array.from({length:trial%7+1},()=>[
      [-.1*width,(random()*2-.5)*height], [1.1*width,(random()*2-.5)*height]
    ]);
    const ticks=Array.from({length:12},(_,i)=>({text:i%2?"−١٢٫٥":"3.5",horizontal:i%2===0,at:random()*(i%2?height:width)}));
    const avoid=[{x:0,y:height-18,width:width*.5,height:18},{x:width*.47,y:4,width:12,height:12}];
    const options={width,height,ticks,avoid,paths,formulas:["x₁ = y","y₂ = x²"]};
    const result=markPlot(options);
    assert.deepEqual(result,markPlot(options));
    if (result.area) shown++;
  }
  assert(shown>160);
});
test("a clear strip can hold three labels above crowded curves", () => {
  const stripe = Array.from({length:25}, (_,i) => [[10*i,21],[10*i,100]]);
  const formulas = ["y₁  sin(x)", "y₂  cos(x)", "y₃  x/3"];
  const {boxes} = markPlot({width:240, height:100, paths:stripe, formulas});
  assert.deepEqual(boxes.map(b=>b.text),formulas);
  assert.equal(new Set(boxes.map(b=>b.y)).size,1);
  assert(boxes[1].x > boxes[0].x + boxes[0].width + 8);
});
test("pin callouts reserve the space occupied by axis numbers", () => {
  const ticks = [{x:100,y:30,width:84,height:32}];
  render({ticks,pins:[pin(92,58),pin(142,70),pin(190,52)]});
});
test("a curve can separate adjacent columns without obscuring any label", () => {
  const formulas = ["y₁  sin(x)", "y₂  cos(x)", "y₃  x/3"];
  const paths = [[[88,-10],[88,110]],[[0,33],[190,33]],[[0,68],[190,68]]];
  const {boxes} = markPlot({width:175,height:100,paths,formulas});
  assert.deepEqual(boxes.map(b=>b.text),formulas);
  assert.equal(boxes[0].x,boxes[1].x);
  assert(boxes[0].x<88 && boxes[2].x>88);
});
