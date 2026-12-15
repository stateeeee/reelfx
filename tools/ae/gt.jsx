(function(){
  var ids={15:1,30:2,58:3,73:4,101:5,115:6,130:7,144:8,158:9,173:10,186:11,201:12,215:13,230:14,245:15,260:16,275:17,291:18,306:19,321:20,335:21,350:22};
  var OUT="/private/tmp/claude-501/s/794183242668/scratchpad/gt/";
  var log=[];
  for (var i=1;i<=app.project.numItems;i++){
    var c=app.project.item(i);
    if(!(c instanceof CompItem) || !ids[c.id]) continue;
    var n=ids[c.id];
    var rf=c.resolutionFactor; c.resolutionFactor=[1,1];
    var step=1/12, k=0;
    for (var t=0; t < c.duration-0.0001; t+=step){
      var tt=Math.round(t/c.frameDuration)*c.frameDuration;
      var nm="TXT"+n+"_f"+(k<10?"0":"")+k+"_t"+tt.toFixed(4)+".png";
      try { c.saveFrameToPng(tt, new File(OUT+nm)); } catch(e){ log.push("ERR "+nm+" "+e); }
      k++;
    }
    c.resolutionFactor=rf;
    log.push("TXT"+n+" frames="+k+" dur="+c.duration);
  }
  var lf=new File(OUT+"_gt.log"); lf.open("w"); lf.write(log.join("\n")); lf.close();
})();
