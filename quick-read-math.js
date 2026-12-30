(() => {
  const MODEL_VERSION = 'quick-read-1'
  const fmt = x => (Math.round(x * 10) / 10).toString()
  const cup=4.25
  const slopeSpeed=[.8,1,1.25,1.5], gradeFactor=[.7,1,1.35], grainFactor=[.9,1,1.15], intentFactor=[1.1,1,.92]
  const gradeName=['Uphill','Level','Downhill'], speedName=['8','10','12','13+'], grainName=['With','Across','Against'], paceName=['Die it','Normal','Firm']
  const proximityBands = [[6, 8, .65, .75], [10, 12, .75, .85], [15, 18, .85, 1]]
  const feet = p => p.steps * 27 / 10
  const spotDistance = p => feet(p) < 2.7 ? 1 : 2
  function proximityFactor(distance) {
    for (const [start, end, from, to] of proximityBands) {
      if (distance <= start) return from
      if (distance < end) return from + (to - from) * (distance - start) / (end - start)
    }
    return 1
  }
  function estimate(p) {
    if (!p.side || !p.slope) return {aim: 0, capped: false}
    const distance = feet(p)
    const raw = distance * (p.slope / 2) * slopeSpeed[p.speed] * gradeFactor[p.grade]
      * grainFactor[p.grain] * proximityFactor(distance) * intentFactor[p.pace]
    const limit = distance * 12 * .30
    return {aim: -p.side * Math.min(raw, limit), capped: raw > limit}
  }
  function clockSide(hour) {
    if (hour === 6 || hour === 12) return 0
    return hour < 6 ? 1 : -1
  }
  function conflict(p) {
    if ((p.side === 0 && p.slope > 0) || (Math.abs(p.side) === 1 && p.slope === 0)) {
      return 'Low point and side slope disagree. Check which way the surface tilts.'
    }
    if ((p.lowPoint === 12 && p.grade !== null && p.grade !== 2) ||
        (p.lowPoint === 6 && p.grade !== null && p.grade !== 0)) {
      return 'Low point and grade disagree. Check uphill or downhill.'
    }
    return ''
  }
  function missingInputs(p) {
    const missing = []
    if (p.steps === null) missing.push('steps')
    if (p.grade === null) missing.push('grade')
    if (p.side === 'unsure') return [...missing, 'low point']
    if (p.slope === 0 || p.side === 0) return missing
    if (p.slope === null) missing.push('side slope')
    if (p.side !== -1 && p.side !== 1) missing.push('low side')
    return missing
  }
  function target(inches) {
    if(!inches) return 'Center cup'
    const n=Math.round(Math.abs(inches)*2/cup)/2
    const word=inches<0?' left':' right'
    if(n===0) return fmt(Math.abs(inches))+'″'+word
    const val=n%.5===0 && n%1!==0?((n<1?'':Math.floor(n))+'½'):n
    return val+(n<=1?' cup':' cups')+word
  }
  const conditions=p=>'Stimp '+speedName[p.speed]+' · '+grainName[p.grain]+' grain · '+paceName[p.pace]
  function cue(p, aim) {
    if(!aim) return feet(p)>30?'Straight start · Finish within 3 ft':'Straight start · '+paceName[p.pace]+' pace'
    const initial=spotDistance(p)*Math.abs(aim)/feet(p)
    const dir=aim<0?'left':'right'
    return 'At '+spotDistance(p)+' ft, start '+fmt(initial)+'″ '+dir+(feet(p)>30?' · 3 ft leave goal':'')
  }
  const api = {MODEL_VERSION, feet, spotDistance, estimate, proximityFactor, clockSide, conflict,
    missingInputs, fmt, target, cue, conditions, intentFactor, slopeSpeed, gradeFactor, grainFactor}
  if (typeof module === 'object' && module.exports) module.exports = api
  else window.CaddieMath = api
})()
