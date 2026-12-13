import test from "node:test";
import assert from "node:assert/strict";
import { paintTraceLabels } from "../web/src/tools/trace-labels.js";

// Record actual drawing commands. Independent geometry checks below never call a layout helper.
const dark = {bg:"#000", textMuted:"#aaa", textPrimary:"#fff", curves:["gold","skyblue"], fontMono:"monospace"};
const light = {bg:"#fafbfd", textMuted:"#515a67", textPrimary:"#1f2937", curves:["blue","red"], fontMono:"monospace"};
const pin = (x,y,label="("+x+", "+y+")",color=0)=>({point:[x,y],label,color});
function render({pins,width=277,height=125,active=null,formulas=null,readout=null,palette=dark,textSize=9,px=x=>x,py=y=>y}){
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
  const options={pins,active,formulas,readout,palette,width,height,px,py,textSize};
  const snapshot=JSON.stringify(options);
  paintTraceLabels(ctx,options);
  assert.deepEqual(ctx,before); assert.equal(stack.length,0); assert.equal(snapshot,JSON.stringify(options));
  const points=pins.map(p=>p.point).concat(active?[active]:[]).map(([x,y])=>[px(x),py(y)]);
  const reserved=[readout,formulas].filter(Boolean).map(r=>[r.x,r.y,r.x+r.width,r.y+r.height]);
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
