(function(){
  var comp=null;
  for (var i=1;i<=app.project.numItems;i++){var it=app.project.item(i); if(it instanceof CompItem && it.id===30) comp=it;}
  var f=new File("/private/tmp/claude-501/s/794183242668/scratchpad/gt/test_TXT2_1.0.png");
  var r = comp.saveFrameToPng(1.0, f);
  var lf=new File("/private/tmp/claude-501/s/794183242668/scratchpad/gt/test.log"); lf.open("w"); lf.write("ret="+r+" exists="+f.exists+" name="+comp.name); lf.close();
})();
