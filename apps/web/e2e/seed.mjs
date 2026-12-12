import { initHome, updateConfig, getRolePack, mergeWithPack, writePersona, enqueueRun, claimNextRun, executeRun, requestApproval, addKnowledge } from '../../../packages/core/dist/index.js';
if (!process.env.CLAUDIA_HOME || !process.env.CLAUDIA_APP_ROOT) throw new Error("Setel CLAUDIA_HOME ke direktori uji baru dan CLAUDIA_APP_ROOT ke repo.");
const { db } = initHome();
const config = updateConfig(c => { c.apiPort = Number(process.env.CLAUDIA_TEST_API_PORT || 4738); c.web.port = 4737; c.owner.name = "Aditya"; c.claudeBin = process.env.CLAUDIA_APP_ROOT + '/packages/core/test/fake-claude.mjs'; });
for (const [id, name, pack] of [['dosen','Dosen','dosen'],['bisnis','Toko Kopi','bisnis'],['developer','Pengembang','developer']]) {
  const spec = mergeWithPack({id, name}, getRolePack(pack));
  spec.jobs.forEach(j => { j.enabled = false; });
  writePersona(db, spec);
}
addKnowledge(db, 'dosen', 'rubrik.md', Buffer.from('# Rubrik tugas\nArgumentasi dan ketelitian.'));
const result = {outcome:'success',sessionId:'c9-fake',resultText:'Rekap selesai.',tokensIn:105,tokensOut:20,costUsd:0,exitCode:0,durationMs:10};
for (const p of ['dosen','bisnis','developer']) {
  enqueueRun(db, {personaId:p,source:'web',prompt:'Rangkum aktivitas hari ini'});
  await executeRun({db,config,runClaudeImpl:async()=>result},claimNextRun(db,4));
}
enqueueRun(db,{personaId:'dosen',source:'web',prompt:'Kirim rekap kelas A'});
const r=claimNextRun(db,4);
await executeRun({db,config,runClaudeImpl:async()=>{
  await requestApproval(db,{runId:r.id,action:'Kirim rekap kelas A',summary:'Kirim ringkasan kepada tiga mahasiswa.',preview:'| Nama | Nilai |\n| --- | --- |\n| Ayu | 90 |\n| Bima | 85 |\n| Citra | 95 |',ttlHours:168});
  return result;
}},r);
console.log('Data uji siap');
