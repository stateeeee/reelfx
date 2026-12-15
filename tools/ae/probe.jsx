var r=[]; r.push(app.project.file ? app.project.file.fsName : "(unsaved)"); r.push(app.project.numItems);
var n=0; for (var i=1;i<=app.project.numItems;i++){var it=app.project.item(i); if (it instanceof CompItem && /^TXT \d+$/.test(it.name)) n++;}
r.push("txtcomps="+n); r.push("dirty="+app.project.dirty);
var f=new File("/private/tmp/claude-501/s/794183242668/scratchpad/probe.txt"); f.open("w"); f.write(r.join(" | ")); f.close();
