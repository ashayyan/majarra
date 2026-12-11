import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
const extra = process.argv.slice(2);
const args = ['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--strict-mcp-config','--mcp-config',(process.env.MCP??'{"mcpServers":{}}'),'--setting-sources','','--no-session-persistence',...(process.env.TOOLS!==undefined?['--tools',process.env.TOOLS]:['--tools','']),'--permission-mode','default',...extra];
const t0 = performance.now();
const c = spawn('claude', args, { stdio: ['pipe','pipe','pipe'], cwd: '/tmp' });
let first = true;
createInterface({ input: c.stdout }).on('line', (l) => {
  let j; try { j = JSON.parse(l); } catch { return; }
  const t = (performance.now()-t0).toFixed(0);
  console.log(t+'ms', j.type, j.subtype ?? '', j.type==='system' && j.subtype==='init' ? `tools=${j.tools?.length}` : '');
  if (j.type==='system' && j.subtype==='init') { c.kill('SIGKILL'); }
});
c.stderr.on('data', d => process.stderr.write('ERR '+d.toString().slice(0,200)+'\n'));
c.stdin.write(JSON.stringify({type:'user',message:{role:'user',content:'hi'}})+'\n');
setTimeout(()=>{ c.kill('SIGKILL'); }, 20000);
