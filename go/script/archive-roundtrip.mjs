// From repo root: node --import tsx go/script/archive-roundtrip.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';

const temp = await mkdtemp(join(tmpdir(), 'td-archive-'));
const projects = join(temp,'node');
const goRoot = join(temp,'go');
let server;
try {
  await mkdir(projects);
  await mkdir(goRoot);
  process.env.DC_PROJECTS = projects;
  const {packProject, unpackProject} = await import('../../apps/server/src/archive.ts');
  const binary = join(temp, 'td-server');
  execFileSync('go', ['build','-C','go','-o',binary,'./cmd/td-server']);
  const socket = createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const addr = `127.0.0.1:${socket.address().port}`;
  socket.close();
  await once(socket,'close');
  server = spawn(binary,['-addr',addr],{env:{...process.env,DC_PROJECTS:goRoot,DC_API_TOKEN:'contract',DC_BASE_PATH:''}});
  await once(server.stderr,'data');
  assert.equal(server.exitCode,null);
  const call = async (path, body) => {
    const res = await fetch(`http://${addr}/api/${path}`,{method:body?'POST':'GET',headers:{Authorization:'Bearer contract','Content-Type':'application/zip'},body});
    if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
    return res;
  };
  for (const [name, sample] of Object.entries({design:'tingly-box-console-canvas',slides:'tingly-design-intro-slides',docs:'tingly-design-guide-doc',motion:'tingly-design-motion','design-system':'tingly-design-system',dashboard:'tingly-box-usage-dashboard'})) {
    const source = join(projects,name);
    await cp(join('projects',sample),source,{recursive:true});
    const assets = ['uploads/file.png','assets/logo.jpg','fonts/font.ttf'];
    if (name==='dashboard') assets.push('data/table.csv');
    if (name==='docs') assets.push('ds/brand/tokens.json','ds/brand/fonts/test.woff2');
    for (const file of assets) {
      await mkdir(dirname(join(source,file)),{recursive:true});
      await writeFile(join(source,file),file.endsWith('.json')?'{}':Buffer.from([1,0,255,5]));
    }
    const packed=await packProject(name,{journal:false,systems:false});
    const imported=await (await call(`archive?file=${name}.zip`,packed.bytes)).json();
    assert.equal(imported.name,name);
    assert.deepEqual(imported.notes,[]);
    const files = (await (await call(`projects/${name}/files`)).json()).files;
    assert.ok(Object.keys(files).length);
    const bytes = new Uint8Array(await (await call(`projects/${name}/archive?journal=0&systems=0`)).arrayBuffer());
    const result = await unpackProject(bytes,`${name}.zip`);
    assert.equal(result.name,`${name}-2`);
    for (const file of [...Object.keys(files),...assets]) {
      const expected = await readFile(join(source,file));
      assert.deepEqual(await readFile(join(goRoot,name,file)),expected,file);
      assert.deepEqual(await readFile(join(projects,result.name,file)),expected,file);
    }
    console.log(name, Object.keys(files).length,'text files,',assets.length,'resources',imported.notes);
  }
} finally {
  if (server && server.exitCode===null) {server.kill(); await once(server,'exit');}
  await rm(temp,{recursive:true,force:true});
}
