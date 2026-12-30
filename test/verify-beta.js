const assert = require('node:assert/strict')
const {readFileSync, mkdtempSync, writeFileSync, rmSync} = require('node:fs')
const {tmpdir} = require('node:os')
const {join, resolve} = require('node:path')
const {runInNewContext} = require('node:vm')
const {execFileSync} = require('node:child_process')
const {estimate, missingInputs, conflict, clockSide, feet, spotDistance, proximityFactor, MODEL_VERSION} = require('../quick-read-math.js')
const {localDay, zip, validateFiles} = require('../field-capture.js')
const root = resolve(__dirname, '..')
const index = readFileSync(join(root, 'index.html'), 'utf8')
const base = {steps: 4, slope: 2, side: -1, grade: 1, speed: 1, grain: 1, pace: 1}
const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-7, a + ' vs ' + b)

function testMath() {
  let cases = 0
  for (let n = 1; n <= 60; n++) {
    for (let s = 1; s <= 10; s++) {
      for (const grade of [0,1,2]) for (const speed of [0,1,2,3]) {
        for (const grain of [0,1,2]) for (const pace of [0,1,2]) {
          const putt = {steps:n/2, slope:s/2, side:-1, grade, speed, grain, pace}
          const {aim,capped} = estimate(putt)
          assert.ok(Number.isFinite(aim) && aim > 0)
          assert.ok(aim <= feet(putt) * 12 * .3 + 1e-9)
          assert.deepEqual(estimate({...putt,side:1}), {aim:-aim,capped})
          assert.ok(spotDistance(putt) <= feet(putt))
          assert.ok(estimate({...putt,slope:(s-1)/2}).aim <= aim)
          assert.ok(n === 1 || estimate({...putt,steps:(n-1)/2}).aim <= aim + 1e-9)
          if (pace < 2) assert.ok(estimate({...putt,pace:pace+1}).aim <= aim)
          cases++
        }
      }
    }
  }
  close(estimate(base).aim, 8.532)
  assert.ok(conflict({...base,side:0}))
  assert.ok(conflict({...base,slope:0}))
  assert.ok(conflict({...base,side:0,lowPoint:12,grade:0}))
  assert.match(conflict({...base,side:0,slope:0,lowPoint:6}), /grade/i)
  assert.equal(conflict({...base,side:0,slope:0,lowPoint:12,grade:2}), '')
  assert.ok(missingInputs({...base,side:'unsure',slope:0}).includes('low point'))
  assert.deepEqual(missingInputs({...base,side:0,slope:0}), [])
  assert.deepEqual(Array.from({length:12},(_,i)=>clockSide(i+1)),[1,1,1,1,1,0,-1,-1,-1,-1,-1,0])
  for (const d of [6,8,10,12,15,18]) close(proximityFactor(d-1e-8),proximityFactor(d+1e-8))
  const extreme = estimate({...base,steps:7,slope:5,grade:2,speed:3,grain:2,pace:0})
  assert.equal(extreme.capped,true)
  close(extreme.aim,68.04)
  return cases
}

async function testOffline() {
  const hits = new Map(), events = {}
  const base = 'https://beta.example.test/putting/'
  const shell = {
    put: async (req,res) => hits.set(String(req.url ?? req),res),
    match: async req => hits.get(String(req.url ?? req))
  }
  let online = true
  const scope = {registration:{scope:base}, addEventListener: (n,f) => {events[n] = f}}
  const fetch = async req => {
    if (!online) throw new Error('no signal')
    const name = new URL(req.url).pathname.split('/').pop()
    return new Response(readFileSync(join(root,name)))
  }
  runInNewContext(readFileSync(join(root,'service-worker.js'),'utf8'), {
    self:scope, caches:{open:async () => shell}, URL, Request, Response, fetch
  })
  let installed
  events.install({waitUntil:value => {installed = value}})
  await installed
  online = false
  let response
  events.fetch({request:{url:base+'?from=home',mode:'navigate',method:'GET'},respondWith:value => {response=value}})
  assert.match(await (await response).clone().text(), /data-caddie-release="v5"/)
  for (const path of ['quick-read-math.js','field-log.js','field-capture.js','register-service-worker.js']) {
    assert.ok(index.includes(path + '?v=5'))
    events.fetch({request:{url:base+path+'?v=5',method:'GET'},respondWith:value => {response=value}})
    assert.ok((await response).ok)
  }
  events.fetch({request:{url:base+'legacy-scorecard.html',mode:'navigate',method:'GET'},respondWith:value => {response=value}})
  assert.match(await (await response).clone().text(), /app\.js\?v=5/)
}

async function testExport() {
  const dir = mkdtempSync(join(tmpdir(),'caddie-beta-'))
  try {
    const putt = {...base,id:'one', schemaVersion:3, signedAimInches:8, distanceFt:10.8, aimSource:'model',
      modelVersion:MODEL_VERSION, outcome:{start:'On line',pace:'Hole high',repeated:true,side:'Low',miss:2}}
    const json = JSON.stringify({version:3,putts:[putt,putt,{...putt,id:'short',outcome:{...putt.outcome,pace:'Short'}}]})
    const input = join(dir,'test.json')
    writeFileSync(input,json)
    const output = execFileSync(process.execPath,['tools/calibrate.js',input],{cwd:root,encoding:'utf8'})
    assert.match(output,/Model: quick-read-1/)
    assert.match(output,/Reads logged: 1/)
    assert.match(output,/1\.250/)
    const result = await zip([{name:'round.json',blob:new Blob([json])},{name:'media/cup.txt',blob:new Blob(['cup'])}])
    const bytes = Buffer.from(await result.arrayBuffer())
    const end = bytes.length - 22
    assert.equal(bytes.readUInt32LE(end),0x06054b50)
    assert.equal(bytes.readUInt16LE(end+10),2)
    let central = bytes.readUInt32LE(end+16)
    let i = 0
    for (const [name, contents] of [['round.json',json],['media/cup.txt','cup']]) {
      assert.equal(bytes.readUInt32LE(central),0x02014b50)
      const local = bytes.readUInt32LE(central+42)
      assert.equal(bytes.readUInt32LE(local),0x04034b50)
      const nameLength = bytes.readUInt16LE(local+26)
      const data = local + 30 + nameLength
      assert.equal(bytes.toString('utf8',local+30,data),name)
      assert.equal(bytes.toString('utf8',data,data+bytes.readUInt32LE(local+18)),contents)
      central += 46 + bytes.readUInt16LE(central+28)
      i++
    }
    assert.equal(i,2)
    assert.equal(localDay(new Date(2026,11,30,23,59)),'2026-12-30')
    assert.equal(localDay(new Date(2026,11,31,0,1)),'2026-12-31')
    assert.throws(()=>validateFiles([{file:{size:42*1024*1024}}]), /40 MB/)
    for (const script of index.matchAll(/<script>([\s\S]*?)<\/script>/g)) new (require('node:vm').Script)(script[1])
  } finally { rmSync(dir,{recursive:true,force:true}) }
}

async function main() {
  const count = testMath()
  await testOffline()
  await testExport()
  console.log('Beta verified: ' + count + ' calculator cases, offline shell, ZIP and calibration export.')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
