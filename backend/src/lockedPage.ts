// Shown on a new machine until the recovery key unlocks the data. No framework, works offline.
export const lockedPage = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Unlock</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fdfcfa;color:#1f1f1f;font:15px/1.5 system-ui,sans-serif}
main{width:min(440px,90vw)}h1{font:600 26px Georgia,serif;margin:0 0 8px}p{color:#666;margin:0 0 18px}
textarea{width:100%;box-sizing:border-box;height:96px;padding:10px;border:1px solid #ddd;border-radius:8px;font:15px ui-monospace,monospace;resize:none}
button{margin-top:12px;width:100%;padding:11px;border:0;border-radius:8px;background:#1f1f1f;color:#fff;font:inherit;cursor:pointer}
.err{color:#d93025;min-height:22px;margin-top:10px}
@media (prefers-color-scheme:dark){body{background:#000;color:#e8e6e3}textarea{background:#111;color:#e8e6e3;border-color:#333}button{background:#e8e6e3;color:#000}}
</style></head><body><main><h1>Unlock your notes</h1>
<p>This machine hasn't opened these notes before. Enter the recovery key you saved when you set up the app.</p>
<textarea id="k" placeholder="XXXX-XXXX-XXXX-…" autofocus></textarea>
<button id="b">Unlock</button><div class="err" id="e"></div></main>
<script>
const b=document.getElementById("b"),e=document.getElementById("e");
b.onclick=async()=>{b.disabled=true;e.textContent="";
 const r=await fetch("/api/unlock",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:document.getElementById("k").value})});
 if(r.ok)location.reload();else{e.textContent=(await r.json().catch(()=>({}))).error||"Couldn't unlock";b.disabled=false}};
</script></body></html>`;
