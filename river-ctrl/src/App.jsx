import { useState, useEffect, useRef, useCallback } from "react";

// ── Palette ───────────────────────────────────────────────────────────────────
const C = {
  bg:'#060a0f', panel:'#0b1018', panelAlt:'#0d1320',
  border:'#162030', borderHi:'#223344',
  accent:'#f5a520', cyan:'#00d8ff', green:'#00ee80', red:'#ff3040',
  text:'#7a9ab8', textHi:'#c0d8f0', textDim:'#2a3a50',
  mapBg:'#07090e', river:'#0b2040', riverDeep:'#0d2e58',
};
const mono = { fontFamily:"'Share Tech Mono','Courier New',monospace" };
const orb  = { fontFamily:"'Orbitron','Courier New',monospace" };

// ── Simulator constants ───────────────────────────────────────────────────────
const TICK_MS      = 120;
const PX_PER_TICK  = 2.8;   // px at 100% throttle, 1× sim speed
const MAX_DEPTH    = 18;
const DRAIN_IDLE   = 0.004;
const DRAIN_SPEED  = 0.012;
const DRAIN_LIGHT  = 0.003;
const GREEK = ['Alpha','Beta','Gamma','Delta','Epsilon','Zeta','Eta','Theta','Iota','Kappa','Lambda','Mu'];

const INIT_NODES = [
  { id:'ROV-01', type:'rov',  label:'Primary ROV', x:295, y:220, heading:135, speed:0, buoyancy:0,  depth:8.4, camera:false, lights:{flood:false,spot:false,ir:false}, battery:87, connected:true,  trail:[] },
  { id:'BUY-01', type:'buoy', label:'Buoy Alpha',  x:200, y:130, heading:0,   speed:0, buoyancy:50, depth:0.2, camera:false, lights:{flood:false,spot:false,ir:false}, battery:92, connected:true,  trail:[] },
  { id:'BUY-02', type:'buoy', label:'Buoy Beta',   x:390, y:275, heading:180, speed:0, buoyancy:50, depth:0.2, camera:false, lights:{flood:false,spot:false,ir:false}, battery:75, connected:true,  trail:[] },
  { id:'BUY-03', type:'buoy', label:'Buoy Gamma',  x:570, y:350, heading:90,  speed:0, buoyancy:50, depth:0.2, camera:false, lights:{flood:false,spot:false,ir:false}, battery:61, connected:false, trail:[] },
];

const pad2     = n => String(Math.floor(Math.abs(n))).padStart(2,'0');
const fmtTime  = d => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
const fmtDur   = s => `${pad2(s/3600)}:${pad2((s%3600)/60)}:${pad2(s%60)}`;
const deepCopy = o => JSON.parse(JSON.stringify(o));

// ── App ───────────────────────────────────────────────────────────────────────
export default function ControlTower() {
  const [nodes,     setNodes]  = useState(deepCopy(INIT_NODES));
  const [selId,     setSelId]  = useState('ROV-01');
  const [recording, setRec]    = useState(false);
  const [recSec,    setRecSec] = useState(0);
  const [clock,     setClock]  = useState(new Date());
  const [simPaused, setPaused] = useState(false);
  const [simSpeed,  setSimSpd] = useState(1);
  const [simTick,   setSimTick]= useState(0);
  const [showAdd,   setShowAdd]= useState(false);
  const [addLabel,  setAddLabel]= useState('');
  const [log, setLog] = useState([
    {t:'08:00:01', msg:'Simulator initialised — physics engine online', lvl:'ok'},
    {t:'08:00:02', msg:'ROV-01 uplink established', lvl:'ok'},
    {t:'08:00:03', msg:'BUY-01 · BUY-02 uplinks established', lvl:'ok'},
    {t:'08:00:04', msg:'BUY-03 signal below threshold', lvl:'warn'},
    {t:'08:00:05', msg:'Awaiting operator input', lvl:'info'},
  ]);

  const logEndRef   = useRef(null);
  const deadRef     = useRef(new Set(['BUY-03']));
  const nodeCounter = useRef(INIT_NODES.filter(n => n.type === 'buoy').length);
  const selNode     = nodes.find(n => n.id === selId);

  // fonts
  useEffect(() => {
    const links = [
      'https://cdn.jsdelivr.net/npm/@fontsource/share-tech-mono@5.0.12/index.css',
      'https://cdn.jsdelivr.net/npm/@fontsource/orbitron@5.0.14/index.css',
    ].map(href => {
      const l = document.createElement('link'); l.rel='stylesheet'; l.href=href;
      document.head.appendChild(l); return l;
    });
    return () => links.forEach(l => { try{document.head.removeChild(l)}catch(_){} });
  }, []);

  useEffect(() => { const t=setInterval(()=>setClock(new Date()),1000); return()=>clearInterval(t); },[]);
  useEffect(() => {
    if (!recording) return;
    const t=setInterval(()=>setRecSec(s=>s+1),1000); return()=>clearInterval(t);
  },[recording]);
  useEffect(()=>{ logEndRef.current?.scrollIntoView({behavior:'smooth'}); },[log]);

  const addLog = useCallback((msg, lvl='info') => {
    setLog(p=>[...p.slice(-100),{t:fmtTime(new Date()),msg,lvl}]);
  },[]);

  // ── Physics tick ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (simPaused) return;
    const t = setInterval(() => {
      setSimTick(s=>s+1);
      setNodes(prev => prev.map(n => {
        if (!n.connected) return n;

        // Directional movement
        const rad = (n.heading * Math.PI) / 180;
        const spd = (n.speed / 100) * PX_PER_TICK * simSpeed;
        const nx  = Math.max(10, Math.min(750, n.x + Math.sin(rad)*spd + (Math.random()-.5)*.3));
        const ny  = Math.max(10, Math.min(470, n.y - Math.cos(rad)*spd + (Math.random()-.5)*.3));

        // Buoyancy drives depth
        let d = n.depth;
        if      (n.buoyancy >  10) d = Math.max(0,         d - 0.07*simSpeed*(n.buoyancy/100));
        else if (n.buoyancy < -10) d = Math.min(MAX_DEPTH,  d + 0.07*simSpeed*(-n.buoyancy/100));

        // Battery drain
        const lights = Object.values(n.lights).filter(Boolean).length;
        const drain  = (DRAIN_IDLE + (n.speed/100)*DRAIN_SPEED + lights*DRAIN_LIGHT) * simSpeed;
        const bat    = Math.max(0, n.battery - drain);

        return { ...n, x:nx, y:ny, depth:d, battery:bat, connected:bat>0,
          trail:[...n.trail.slice(-30),{x:n.x,y:n.y}] };
      }));
    }, TICK_MS);
    return () => clearInterval(t);
  }, [simPaused, simSpeed]);

  // Battery death / revival log events
  useEffect(() => {
    nodes.forEach(n => {
      const dead = deadRef.current.has(n.id);
      if (n.battery <= 0 && !dead) { deadRef.current.add(n.id); addLog(`${n.id} battery depleted — signal lost`,'error'); }
      if (n.battery > 5 && dead && n.id !== 'BUY-03') { deadRef.current.delete(n.id); addLog(`${n.id} signal restored`,'ok'); }
    });
  }, [nodes, addLog]);

  // ── Mutations ───────────────────────────────────────────────────────────────
  const upd  = (id,kv) => setNodes(p=>p.map(n=>n.id===id?{...n,...kv}:n));
  const updL = (id,sub,v) => setNodes(p=>p.map(n=>n.id===id?{...n,lights:{...n.lights,[sub]:v}}:n));

  const recharge = id => {
    deadRef.current.delete(id);
    setNodes(p=>p.map(n=>n.id===id?{...n,battery:100,connected:true}:n));
    addLog(`${id} battery recharged`,'ok');
  };

  const resetSim = () => {
    deadRef.current = new Set(['BUY-03']);
    nodeCounter.current = INIT_NODES.filter(n=>n.type==='buoy').length;
    setNodes(deepCopy(INIT_NODES));
    setSelId('ROV-01');
    addLog('Simulation reset — all nodes returned to origin','warn');
  };

  const deployNode = () => {
    nodeCounter.current++;
    const id    = `BUY-${String(nodeCounter.current).padStart(2,'0')}`;
    const label = addLabel.trim() || `Buoy ${GREEK[nodeCounter.current-1]||nodeCounter.current}`;
    setNodes(p=>[...p,{
      id,type:'buoy',label,
      x:220+Math.random()*140, y:60+Math.random()*380,
      heading:0,speed:0,buoyancy:50,depth:0.2,
      camera:false,lights:{flood:false,spot:false,ir:false},
      battery:100,connected:true,trail:[],
    }]);
    setSelId(id);
    addLog(`${id} (${label}) deployed`,'ok');
    setShowAdd(false); setAddLabel('');
  };

  const velX = selNode ? (Math.sin(selNode.heading*Math.PI/180)*(selNode.speed/100)*PX_PER_TICK*simSpeed).toFixed(2) : '0.00';
  const velY = selNode ? (Math.cos(selNode.heading*Math.PI/180)*(selNode.speed/100)*PX_PER_TICK*simSpeed).toFixed(2) : '0.00';

  return (
    <div style={{display:'flex',flexDirection:'column',height:'100vh',minHeight:'560px',background:C.bg,color:C.text,...mono,fontSize:'11px',overflow:'hidden',userSelect:'none',position:'relative'}}>

      {/* HEADER */}
      <div style={{height:44,flexShrink:0,display:'flex',alignItems:'center',padding:'0 16px',gap:12,background:C.panel,borderBottom:`1px solid ${C.border}`}}>
        <span style={{...orb,fontSize:'14px',fontWeight:800,color:C.accent,letterSpacing:'4px'}}>RIVER·CTRL</span>
        <span style={{color:C.borderHi}}>│</span>
        <span style={{color:C.textDim,fontSize:'9px',letterSpacing:'2px'}}>FIELD OPS CONTROL TOWER v1.1</span>
        <div style={{flex:1}}/>
        {nodes.map(n=>(
          <div key={n.id} onClick={()=>setSelId(n.id)} style={{display:'flex',alignItems:'center',gap:4,cursor:'pointer',padding:'2px 8px',borderRadius:2,border:`1px solid ${n.id===selId?C.borderHi:C.border}`,background:n.id===selId?'rgba(255,255,255,.03)':'transparent'}}>
            <div style={{width:6,height:6,borderRadius:'50%',background:n.connected?C.green:C.red,boxShadow:n.connected?`0 0 5px ${C.green}`:'none'}}/>
            <span style={{fontSize:'9px',color:n.connected?C.textHi:C.textDim}}>{n.id}</span>
          </div>
        ))}
        <span style={{color:C.borderHi}}>│</span>
        <button onClick={()=>{const on=!recording;setRec(on);if(on)setRecSec(0);addLog(on?'Recording started':'Recording stopped',on?'ok':'warn');}}
          style={{display:'flex',alignItems:'center',gap:6,padding:'4px 12px',background:recording?'rgba(255,48,64,.12)':'transparent',border:`1px solid ${recording?C.red:C.borderHi}`,borderRadius:2,cursor:'pointer',color:recording?C.red:C.text,...mono,fontSize:'10px'}}>
          <div style={{width:7,height:7,borderRadius:'50%',background:recording?C.red:C.textDim,animation:recording?'blink 1s infinite':'none'}}/>
          {recording?fmtDur(recSec):'RECORD'}
        </button>
        <span style={{...orb,fontSize:'13px',color:C.cyan,letterSpacing:'3px',minWidth:'72px',textAlign:'right'}}>{fmtTime(clock)}</span>
      </div>

      {/* SIM CONTROLS BAR */}
      <div style={{height:30,flexShrink:0,display:'flex',alignItems:'center',padding:'0 16px',gap:8,background:'#090e16',borderBottom:`1px solid ${C.border}`}}>
        <span style={{color:C.textDim,fontSize:'9px',letterSpacing:'2px',marginRight:2}}>SIMULATOR</span>
        <Pill active={!simPaused} color={C.green} onClick={()=>{setPaused(!simPaused);addLog(simPaused?'Simulation resumed':'Simulation paused',simPaused?'ok':'warn');}}>
          {simPaused?'▶ RESUME':'⏸ PAUSE'}
        </Pill>
        <span style={{color:C.border}}>│</span>
        <span style={{color:C.textDim,fontSize:'9px'}}>SPEED</span>
        {[1,2,5,10].map(s=>(
          <Pill key={s} active={simSpeed===s} color={C.cyan} onClick={()=>{setSimSpd(s);addLog(`Sim speed → ${s}×`);}}>
            {s}×
          </Pill>
        ))}
        <span style={{color:C.border}}>│</span>
        <Pill color={C.accent} onClick={resetSim}>⟳ RESET</Pill>
        <div style={{flex:1}}/>
        <span style={{fontSize:'9px',color:C.textDim,...mono}}>TICK</span>
        <span style={{...orb,fontSize:'9px',color:C.textDim,minWidth:52}}>{String(simTick).padStart(6,'0')}</span>
        <div style={{width:6,height:6,borderRadius:'50%',background:simPaused?C.textDim:C.green,boxShadow:simPaused?'none':`0 0 5px ${C.green}`,animation:simPaused?'none':'blink 1.4s infinite'}}/>
        <span style={{fontSize:'9px',color:simPaused?C.textDim:C.green}}>{simPaused?'PAUSED':'RUNNING'}</span>
      </div>

      {/* BODY */}
      <div style={{display:'flex',flex:1,overflow:'hidden'}}>

        {/* LEFT */}
        <div style={{width:232,flexShrink:0,borderRight:`1px solid ${C.border}`,display:'flex',flexDirection:'column',overflow:'hidden',background:C.panelAlt}}>
          <div style={{display:'flex',alignItems:'center',padding:'0 6px 0 12px',borderBottom:`1px solid ${C.border}`,background:'#0a0e14',flexShrink:0}}>
            <span style={{color:C.accent,fontSize:'9px',letterSpacing:'2px',flex:1,padding:'6px 0'}}>NODES</span>
            <button onClick={()=>setShowAdd(true)} style={{padding:'3px 10px',background:`${C.green}12`,border:`1px solid ${C.green}`,borderRadius:2,cursor:'pointer',color:C.green,fontSize:'9px',...mono,letterSpacing:'1px'}}>+ ADD BUOY</button>
          </div>
          <div style={{borderBottom:`1px solid ${C.border}`,flexShrink:0}}>
            {nodes.map(n=>{
              const nc=n.type==='rov'?C.cyan:C.accent;
              const isSel=n.id===selId;
              return (
                <div key={n.id} onClick={()=>setSelId(n.id)} style={{display:'flex',alignItems:'center',padding:'6px 10px 6px 12px',cursor:'pointer',gap:8,background:isSel?`rgba(${n.type==='rov'?'0,216,255':'245,165,32'},.07)`:'transparent',borderLeft:`2px solid ${isSel?nc:C.border}`}}>
                  <div style={{width:8,height:8,borderRadius:n.type==='rov'?'2px':'50%',flexShrink:0,transform:n.type==='rov'?'rotate(45deg)':'none',background:n.connected?nc:C.textDim,boxShadow:n.connected?`0 0 6px ${nc}`:'none'}}/>
                  <div style={{flex:1,overflow:'hidden'}}>
                    <div style={{color:isSel?C.textHi:C.text,fontSize:'11px',lineHeight:1.3}}>{n.id}</div>
                    <div style={{color:C.textDim,fontSize:'9px'}}>{n.label}</div>
                  </div>
                  <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:2}}>
                    <BattBar pct={n.battery}/>
                    {n.battery<5&&(
                      <button onClick={e=>{e.stopPropagation();recharge(n.id);}} style={{fontSize:'8px',padding:'1px 5px',background:`${C.accent}18`,border:`1px solid ${C.accent}`,borderRadius:2,cursor:'pointer',color:C.accent,...mono}}>CHRG</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {selNode&&(
            <div style={{flex:1,overflowY:'auto',padding:'0 12px 12px'}}>
              <CtrlLbl>VECTOR · HEADING</CtrlLbl>
              <HeadingPad heading={selNode.heading} onChange={deg=>{upd(selId,{heading:deg});addLog(`${selId} heading → ${deg}°`);}}/>
              <CtrlLbl>THROTTLE</CtrlLbl>
              <SldRow min={0} max={100} value={selNode.speed} color={C.cyan} label={`${selNode.speed}%`} onChange={v=>{upd(selId,{speed:v});if(v===0)addLog(`${selId} all stop`);}}/>
              <CtrlLbl>BUOYANCY</CtrlLbl>
              <div style={{display:'flex',alignItems:'center',gap:5}}>
                <span style={{fontSize:'8px',color:C.cyan,flexShrink:0}}>▼DIV</span>
                <SldRow min={-100} max={100} value={selNode.buoyancy} color={C.accent} label={`${selNode.buoyancy>0?'+':''}${selNode.buoyancy}`} onChange={v=>upd(selId,{buoyancy:v})} inline/>
                <span style={{fontSize:'8px',color:C.green,flexShrink:0}}>SRF▲</span>
              </div>
              <div style={{textAlign:'center',fontSize:'9px',marginTop:4,color:selNode.buoyancy>10?C.green:selNode.buoyancy<-10?C.cyan:C.textDim}}>
                {selNode.buoyancy>10?'▲ SURFACING':selNode.buoyancy<-10?'▼ DIVING':'─ NEUTRAL BUOYANCY'}
              </div>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:4,marginTop:10}}>
                <StatBox label="DEPTH"  value={`${selNode.depth.toFixed(1)}m`} color={C.cyan}/>
                <StatBox label="SPEED"  value={`${selNode.speed}%`}/>
                <StatBox label="VEL·X"  value={velX} color={C.textDim}/>
                <StatBox label="VEL·Y"  value={velY} color={C.textDim}/>
              </div>
              {!selNode.connected&&(
                <button onClick={()=>recharge(selId)} style={{width:'100%',marginTop:10,padding:'6px',background:`${C.accent}15`,border:`1px solid ${C.accent}`,borderRadius:2,cursor:'pointer',color:C.accent,fontSize:'10px',...mono,letterSpacing:'1px'}}>
                  ⚡ RECHARGE BATTERY
                </button>
              )}
            </div>
          )}
        </div>

        {/* CENTER */}
        <div style={{flex:1,display:'flex',flexDirection:'column',overflow:'hidden'}}>
          <div style={{height:30,flexShrink:0,display:'flex',alignItems:'center',padding:'0 12px',gap:12,background:C.panelAlt,borderBottom:`1px solid ${C.border}`}}>
            <span style={{color:C.accent,fontSize:'9px',letterSpacing:'2px'}}>TOPOGRAPHIC MAP</span>
            <span style={{color:C.borderHi}}>·</span>
            <span style={{color:C.textDim,fontSize:'9px'}}>SECTOR 7 · RIVER ALPHA</span>
            <div style={{flex:1}}/>
            <span style={{color:C.textDim,fontSize:'9px'}}>LAT 41.8781°N  LON 87.6298°W</span>
          </div>
          <div style={{flex:1,overflow:'hidden'}}>
            <TopoMap nodes={nodes} selId={selId} setSelId={setSelId}/>
          </div>
          <div style={{height:110,flexShrink:0,borderTop:`1px solid ${C.border}`,display:'flex',flexDirection:'column'}}>
            <div style={{padding:'4px 12px',borderBottom:`1px solid ${C.border}`,color:C.accent,fontSize:'9px',letterSpacing:'2px',background:C.panelAlt,flexShrink:0}}>EVENT LOG</div>
            <div style={{flex:1,overflowY:'auto',padding:'4px 12px',background:C.bg}}>
              {log.map((l,i)=>(
                <div key={i} style={{display:'flex',gap:8,marginBottom:1,lineHeight:1.7}}>
                  <span style={{color:C.textDim,flexShrink:0,fontSize:'10px'}}>{l.t}</span>
                  <span style={{color:l.lvl==='ok'?C.green:l.lvl==='warn'?C.accent:l.lvl==='error'?C.red:C.borderHi,flexShrink:0}}>›</span>
                  <span style={{color:l.lvl==='ok'?C.textHi:l.lvl==='warn'?C.accent:l.lvl==='error'?C.red:C.text,fontSize:'10px'}}>{l.msg}</span>
                </div>
              ))}
              <div ref={logEndRef}/>
            </div>
          </div>
        </div>

        {/* RIGHT */}
        <div style={{width:252,flexShrink:0,borderLeft:`1px solid ${C.border}`,display:'flex',flexDirection:'column',overflow:'hidden',background:C.panelAlt}}>
          {selNode&&<RightPanel node={selNode} upd={upd} updL={updL} addLog={addLog} clock={clock} simSpeed={simSpeed} simTick={simTick}/>}
        </div>
      </div>

      {/* ADD BUOY MODAL */}
      {showAdd&&(
        <div style={{position:'absolute',inset:0,background:'rgba(0,0,0,.78)',zIndex:100,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div style={{background:C.panel,border:`1px solid ${C.borderHi}`,borderRadius:4,padding:28,minWidth:310,...mono}}>
            <div style={{...orb,color:C.accent,fontSize:'11px',letterSpacing:'3px',marginBottom:20}}>DEPLOY NEW BUOY</div>
            <div style={{marginBottom:14}}>
              <div style={{color:C.textDim,fontSize:'9px',marginBottom:5,letterSpacing:'1px'}}>UNIT LABEL</div>
              <input autoFocus value={addLabel} onChange={e=>setAddLabel(e.target.value)} onKeyDown={e=>e.key==='Enter'&&deployNode()}
                placeholder={`Buoy ${GREEK[nodeCounter.current]||nodeCounter.current+1}`}
                style={{width:'100%',background:C.bg,border:`1px solid ${C.borderHi}`,color:C.textHi,padding:'6px 10px',...mono,fontSize:'11px',borderRadius:2,boxSizing:'border-box'}}/>
            </div>
            <div style={{marginBottom:20,padding:'10px',background:C.bg,border:`1px solid ${C.border}`,borderRadius:2}}>
              {[
                {l:'NODE ID',  v:`BUY-${String(nodeCounter.current+1).padStart(2,'0')}`},
                {l:'POSITION', v:'Random — river bounds'},
                {l:'BATTERY',  v:'100%'},
                {l:'STATUS',   v:'Connected'},
              ].map(({l,v})=>(
                <div key={l} style={{display:'flex',justifyContent:'space-between',padding:'3px 0',borderBottom:`1px solid ${C.border}`}}>
                  <span style={{color:C.textDim,fontSize:'9px'}}>{l}</span>
                  <span style={{color:C.textHi,fontSize:'9px'}}>{v}</span>
                </div>
              ))}
            </div>
            <div style={{display:'flex',gap:8}}>
              <button onClick={deployNode} style={{flex:1,padding:'8px',background:`${C.green}15`,border:`1px solid ${C.green}`,borderRadius:2,cursor:'pointer',color:C.green,fontSize:'10px',...mono,letterSpacing:'1px'}}>▶ DEPLOY</button>
              <button onClick={()=>{setShowAdd(false);setAddLabel('');}} style={{flex:1,padding:'8px',background:'transparent',border:`1px solid ${C.border}`,borderRadius:2,cursor:'pointer',color:C.textDim,fontSize:'10px',...mono}}>✕ CANCEL</button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes blink{0%,100%{opacity:1}50%{opacity:.15}}
        ::-webkit-scrollbar{width:3px;height:3px}
        ::-webkit-scrollbar-track{background:${C.bg}}
        ::-webkit-scrollbar-thumb{background:${C.borderHi};border-radius:2px}
        button:focus,input:focus{outline:none}
        input[type=range]{-webkit-appearance:none;height:3px;border-radius:2px;background:${C.border};cursor:pointer}
        input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:11px;height:11px;border-radius:50%;margin-top:-4px}
        input::placeholder{color:${C.textDim}}
      `}</style>
    </div>
  );
}

// ── Shared components ─────────────────────────────────────────────────────────
function Pill({children,active,color,onClick}){
  return <button onClick={onClick} style={{padding:'2px 10px',background:active?`${color}18`:'transparent',border:`1px solid ${active?color:C.border}`,borderRadius:2,cursor:'pointer',color:active?color:C.textDim,fontSize:'9px',...mono,letterSpacing:'1px'}}>{children}</button>;
}
function CtrlLbl({children}){
  return <div style={{color:C.accent,fontSize:'9px',letterSpacing:'1.5px',marginTop:10,marginBottom:4}}>{children}</div>;
}
function StatBox({label,value,color}){
  return (
    <div style={{padding:'5px 7px',background:C.bg,border:`1px solid ${C.border}`,borderRadius:2}}>
      <div style={{color:C.textDim,fontSize:'8px',marginBottom:2}}>{label}</div>
      <div style={{...orb,color:color||C.textHi,fontSize:'11px'}}>{value}</div>
    </div>
  );
}
function BattBar({pct}){
  const col=pct>50?C.green:pct>20?C.accent:C.red;
  return (
    <div style={{display:'flex',alignItems:'center',gap:3,flexShrink:0}}>
      <div style={{width:18,height:7,border:`1px solid ${col}`,borderRadius:1,position:'relative',opacity:.85}}>
        <div style={{position:'absolute',left:1,top:1,bottom:1,width:`${Math.max(0,(pct/100)*14)}px`,background:col,borderRadius:1,transition:'width .4s'}}/>
        <div style={{position:'absolute',right:-2,top:2,width:2,height:3,background:col}}/>
      </div>
      <span style={{fontSize:'8px',color:col}}>{Math.floor(pct)}%</span>
    </div>
  );
}
function SldRow({min,max,value,color,label,onChange,inline}){
  return (
    <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:inline?0:4}}>
      <input type="range" min={min} max={max} value={value} style={{flex:1,accentColor:color}} onChange={e=>onChange(+e.target.value)}/>
      <span style={{color,fontSize:'10px',minWidth:36,textAlign:'right',...mono}}>{label}</span>
    </div>
  );
}
function HeadingPad({heading,onChange}){
  const dirs=[
    {l:'NW',d:315},{l:'N',d:0},{l:'NE',d:45},
    {l:'W',d:270},{l:'·',d:-1},{l:'E',d:90},
    {l:'SW',d:225},{l:'S',d:180},{l:'SE',d:135},
  ];
  return (
    <div style={{display:'flex',gap:10,alignItems:'center',marginBottom:8}}>
      <div style={{display:'grid',gridTemplateColumns:'repeat(3,30px)',gridTemplateRows:'repeat(3,30px)',gap:2}}>
        {dirs.map(({l,d})=>{
          const ctr=d===-1;
          const active=!ctr&&Math.abs(((heading-d+360)%360))<23;
          return <button key={l} onClick={()=>!ctr&&onChange(d)} style={{width:30,height:30,background:active?'rgba(245,165,32,.22)':'rgba(0,0,0,.4)',border:`1px solid ${active?C.accent:C.borderHi}`,borderRadius:ctr?'50%':3,cursor:ctr?'default':'pointer',color:active?C.accent:ctr?C.textDim:C.text,fontSize:l.length>1?'8px':'11px',...mono}}>{l}</button>;
        })}
      </div>
      <CompassRose heading={heading}/>
    </div>
  );
}
function CompassRose({heading}){
  const sz=60,cx=sz/2,cy=sz/2,r=sz/2-4;
  const rad=a=>(a-90)*Math.PI/180;
  const nx=cx+Math.cos(rad(heading))*(r-7);
  const ny=cy+Math.sin(rad(heading))*(r-7);
  return (
    <svg width={sz} height={sz+12} style={{overflow:'visible'}}>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={C.border} strokeWidth=".8"/>
      <circle cx={cx} cy={cy} r={r-7} fill="none" stroke={C.borderHi} strokeWidth=".5" strokeDasharray="2 5"/>
      {['N','E','S','W'].map((d,i)=>{const a=rad(i*90);return <text key={d} x={cx+Math.cos(a)*(r-2)} y={cy+Math.sin(a)*(r-2)} textAnchor="middle" dominantBaseline="central" fontSize="7" fill={d==='N'?C.accent:C.textDim} fontFamily="'Share Tech Mono','Courier New',monospace">{d}</text>;})}
      <line x1={cx} y1={cy} x2={nx} y2={ny} stroke={C.accent} strokeWidth="1.5" strokeLinecap="round"/>
      <circle cx={nx} cy={ny} r="2.5" fill={C.accent}/>
      <circle cx={cx} cy={cy} r="1.5" fill={C.borderHi}/>
      <text x={cx} y={sz+10} textAnchor="middle" fontSize="9" fill={C.accent} fontFamily="'Orbitron','Courier New',monospace">{heading}°</text>
    </svg>
  );
}

// ── Topo map ──────────────────────────────────────────────────────────────────
function TopoMap({nodes,selId,setSelId}){
  const LB="M 255 0 C 230 70 275 130 245 190 C 215 250 175 285 188 342 C 201 399 248 432 228 476";
  const RB="M 375 0 C 350 70 395 130 365 190 C 335 250 295 285 308 342 C 321 399 368 432 348 476";
  const FILL=`${LB} L 228 480 L 348 480 L 348 476 C 368 432 321 399 308 342 C 295 285 335 250 365 190 C 395 130 350 70 375 0 Z`;
  return (
    <svg width="100%" height="100%" viewBox="0 0 760 480" preserveAspectRatio="xMidYMid meet" style={{background:C.mapBg,display:'block'}}>
      <defs>
        <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0L0 0 0 40" fill="none" stroke={C.border} strokeWidth=".4"/></pattern>
        <pattern id="fg"   width="8"  height="8"  patternUnits="userSpaceOnUse"><path d="M8 0L0 0 0 8"   fill="none" stroke={C.border} strokeWidth=".15" opacity=".5"/></pattern>
        <pattern id="scan" width="1"  height="4"  patternUnits="userSpaceOnUse"><rect width="1" height="1" fill="rgba(0,0,0,.14)"/></pattern>
        <marker id="arrowV" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
          <path d="M2 1L8 5L2 9" fill="none" stroke="context-stroke" strokeWidth="2" strokeLinecap="round"/>
        </marker>
      </defs>
      <rect width="760" height="480" fill={C.mapBg}/>
      <rect width="760" height="480" fill="url(#fg)"/>
      <rect width="760" height="480" fill="url(#grid)"/>
      <path d={FILL} fill={C.river}/>
      <path d="M 310 0 C 285 70 333 130 302 190 C 271 250 233 285 246 342 C 259 399 306 432 286 476 L 296 476 C 316 432 269 399 256 342 C 243 285 283 250 314 190 C 345 130 300 70 325 0 Z" fill={C.riverDeep} opacity=".7"/>
      <path d={LB} fill="none" stroke="#1a3a60" strokeWidth="1.5"/>
      <path d={RB} fill="none" stroke="#1a3a60" strokeWidth="1.5"/>
      {[{x:415,y:80,v:'~2.1m'},{x:415,y:220,v:'~5.4m'},{x:415,y:360,v:'~8.3m'}].map(o=>(
        <text key={o.v} x={o.x} y={o.y} fontSize="8" fill={C.textDim} fontFamily="'Share Tech Mono','Courier New',monospace">{o.v}</text>
      ))}
      {/* ROV comms radius */}
      {nodes.filter(n=>n.type==='rov'&&n.connected).map(n=>(
        <circle key={`rc-${n.id}`} cx={n.x} cy={n.y} r="90" fill="none" stroke={C.cyan} strokeWidth=".4" strokeDasharray="5 7" opacity=".18"/>
      ))}
      {/* Comm links */}
      {(()=>{const rov=nodes.find(n=>n.type==='rov');if(!rov)return null;
        return nodes.filter(n=>n.type==='buoy'&&n.connected).map(n=>(
          <line key={`lnk-${n.id}`} x1={rov.x} y1={rov.y} x2={n.x} y2={n.y} stroke={C.borderHi} strokeWidth=".6" strokeDasharray="6 5" opacity=".5"/>
        ));
      })()}
      {/* Velocity vectors */}
      {nodes.filter(n=>n.connected&&n.speed>0).map(n=>{
        const rad=(n.heading*Math.PI)/180, len=14+(n.speed/100)*28;
        return <line key={`v-${n.id}`} x1={n.x} y1={n.y} x2={n.x+Math.sin(rad)*len} y2={n.y-Math.cos(rad)*len}
          stroke={n.type==='rov'?C.cyan:C.accent} strokeWidth="1.5" opacity=".7" markerEnd="url(#arrowV)"/>;
      })}
      {/* Trails */}
      {nodes.map(n=>n.trail.length>1&&(
        <polyline key={`tr-${n.id}`} points={n.trail.map(p=>`${p.x},${p.y}`).join(' ')} fill="none"
          stroke={n.type==='rov'?C.cyan:C.accent} strokeWidth=".9" opacity=".18"/>
      ))}
      {/* Nodes */}
      {nodes.map(n=>{
        const nc=n.type==='rov'?C.cyan:C.accent;
        const isSel=n.id===selId;
        return (
          <g key={n.id} onClick={()=>setSelId(n.id)} style={{cursor:'pointer'}}>
            {n.connected&&<circle cx={n.x} cy={n.y} r="8" fill="none" stroke={nc} strokeWidth=".8"><animate attributeName="r" values="5;22" dur="2.2s" repeatCount="indefinite"/><animate attributeName="opacity" values=".6;0" dur="2.2s" repeatCount="indefinite"/></circle>}
            {isSel&&<circle cx={n.x} cy={n.y} r="18" fill="none" stroke={nc} strokeWidth=".8" strokeDasharray="4 3" opacity=".7"/>}
            {n.type==='rov'
              ?<polygon points={`${n.x},${n.y-8} ${n.x+7},${n.y+5} ${n.x},${n.y+1} ${n.x-7},${n.y+5}`} fill={n.connected?`${nc}cc`:'none'} stroke={nc} strokeWidth="1.2" opacity={n.connected?1:.3}/>
              :<circle cx={n.x} cy={n.y} r="6" fill={n.connected?`${nc}bb`:'none'} stroke={nc} strokeWidth="1.2" opacity={n.connected?1:.3}/>
            }
            <rect x={n.x+10} y={n.y-8} width={44} height={13} fill={C.panel} rx="2" opacity=".9"/>
            <text x={n.x+13} y={n.y+1} fontSize="8" fill={isSel?C.textHi:C.textDim} fontFamily="'Share Tech Mono','Courier New',monospace">{n.id}</text>
          </g>
        );
      })}
      {/* Compass */}
      <g transform="translate(710,14)">
        <circle cx="16" cy="16" r="14" fill={C.panel} stroke={C.border} strokeWidth=".8"/>
        {['N','E','S','W'].map((d,i)=>{const a=(i*90-90)*Math.PI/180;return <text key={d} x={16+Math.cos(a)*9.5} y={16+Math.sin(a)*9.5} textAnchor="middle" dominantBaseline="central" fontSize="6.5" fill={d==='N'?C.accent:C.textDim} fontFamily="'Share Tech Mono','Courier New',monospace">{d}</text>;})}
        <line x1="16" y1="12" x2="16" y2="5" stroke={C.accent} strokeWidth="1.2" strokeLinecap="round"/>
      </g>
      <g transform="translate(14,462)">
        <line x1="0" y1="0" x2="40" y2="0" stroke={C.textDim} strokeWidth=".8"/>
        <line x1="0" y1="-3" x2="0" y2="3" stroke={C.textDim} strokeWidth=".8"/>
        <line x1="40" y1="-3" x2="40" y2="3" stroke={C.textDim} strokeWidth=".8"/>
        <text x="20" y="-5" textAnchor="middle" fontSize="8" fill={C.textDim} fontFamily="'Share Tech Mono','Courier New',monospace">10 m</text>
      </g>
      <rect width="760" height="480" fill="url(#scan)" pointerEvents="none"/>
    </svg>
  );
}

// ── Right panel ───────────────────────────────────────────────────────────────
function RightPanel({node,upd,updL,addLog,clock,simSpeed,simTick}){
  const nc=node.type==='rov'?C.cyan:C.accent;
  return (
    <>
      <div style={{padding:'5px 12px',borderBottom:`1px solid ${C.border}`,color:C.accent,fontSize:'9px',letterSpacing:'2px',background:'#0a0e14',flexShrink:0}}>CAM · {node.id}</div>
      <div style={{height:126,flexShrink:0,background:'#000',position:'relative',borderBottom:`1px solid ${C.border}`,overflow:'hidden'}}>
        {node.camera?(
          <>
            <div style={{position:'absolute',inset:0,background:'linear-gradient(160deg,#08180e,#0c1c14 50%,#111608)'}}/>
            <div style={{position:'absolute',inset:0,backgroundImage:'repeating-linear-gradient(0deg,transparent,transparent 2px,rgba(0,0,0,.12) 2px,rgba(0,0,0,.12) 4px)'}}/>
            <div style={{position:'absolute',top:5,left:8,...mono,fontSize:'9px',color:C.green,letterSpacing:'1px'}}>● LIVE</div>
            <div style={{position:'absolute',top:5,right:8,...mono,fontSize:'9px',color:C.textDim}}>{fmtTime(clock)}</div>
            <div style={{position:'absolute',bottom:5,left:8,...mono,fontSize:'9px',color:C.cyan}}>Z {node.depth.toFixed(1)}m</div>
            <div style={{position:'absolute',bottom:5,right:8,...mono,fontSize:'9px',color:C.textDim}}>HDG {node.heading}°</div>
            <div style={{position:'absolute',left:'50%',top:'50%',transform:'translate(-50%,-50%)',width:28,height:28}}>
              <div style={{position:'absolute',top:'50%',left:0,right:0,height:1,background:`${C.green}28`}}/>
              <div style={{position:'absolute',left:'50%',top:0,bottom:0,width:1,background:`${C.green}28`}}/>
              <div style={{position:'absolute',top:'50%',left:'50%',transform:'translate(-50%,-50%)',width:8,height:8,border:`1px solid ${C.green}45`,borderRadius:'50%'}}/>
            </div>
          </>
        ):(
          <div style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',height:'100%',gap:5}}>
            <div style={{width:34,height:26,border:`1px solid ${C.border}`,borderRadius:2,display:'flex',alignItems:'center',justifyContent:'center'}}>
              <div style={{width:8,height:8,borderRadius:'50%',background:C.border}}/>
            </div>
            <span style={{fontSize:'9px',color:C.textDim,...mono}}>CAMERA OFFLINE</span>
          </div>
        )}
      </div>
      <div style={{padding:'5px 12px',borderBottom:`1px solid ${C.border}`,color:C.accent,fontSize:'9px',letterSpacing:'2px',background:'#0a0e14',flexShrink:0}}>OPTICAL SYSTEMS</div>
      <div style={{padding:'8px 12px',display:'flex',flexDirection:'column',gap:6,borderBottom:`1px solid ${C.border}`,flexShrink:0}}>
        {[
          {k:'camera',lbl:'MAIN CAMERA',   col:C.green,isMain:true},
          {k:'flood', lbl:'FLOOD LIGHT',   col:C.accent},
          {k:'spot',  lbl:'SPOT LIGHT',    col:C.accent},
          {k:'ir',    lbl:'IR ILLUMINATOR',col:'#ff7050'},
        ].map(({k,lbl,col,isMain})=>{
          const val=isMain?node.camera:node.lights[k];
          const toggle=()=>{
            if(isMain){upd(node.id,{camera:!node.camera});addLog(`${node.id} camera ${!node.camera?'ON':'OFF'}`);}
            else{updL(node.id,k,!node.lights[k]);addLog(`${node.id} ${lbl.toLowerCase()} ${!node.lights[k]?'ON':'OFF'}`);}
          };
          return (
            <div key={k} style={{display:'flex',alignItems:'center',gap:8}}>
              <div style={{width:7,height:7,borderRadius:'50%',background:val?col:C.border,boxShadow:val?`0 0 5px ${col}`:'none',flexShrink:0}}/>
              <span style={{flex:1,color:val?C.textHi:C.textDim,fontSize:'10px',...mono}}>{lbl}</span>
              <button onClick={toggle} style={{padding:'2px 10px',background:val?`${col}18`:C.bg,border:`1px solid ${val?col:C.border}`,borderRadius:2,cursor:'pointer',color:val?col:C.textDim,fontSize:'9px',...mono}}>{val?'ON':'OFF'}</button>
            </div>
          );
        })}
      </div>
      <div style={{padding:'5px 12px',borderBottom:`1px solid ${C.border}`,color:C.accent,fontSize:'9px',letterSpacing:'2px',background:'#0a0e14',flexShrink:0}}>TELEMETRY</div>
      <div style={{flex:1,overflowY:'auto',padding:'6px 12px'}}>
        {[
          {l:'NODE ID',  v:node.id,                                     col:nc},
          {l:'TYPE',     v:node.type.toUpperCase()},
          {l:'STATUS',   v:node.connected?'CONNECTED':'OFFLINE',        col:node.connected?C.green:C.red},
          {l:'HEADING',  v:`${node.heading}°`,                          isOrb:true},
          {l:'THROTTLE', v:`${node.speed}%`,                            isOrb:true},
          {l:'BUOYANCY', v:`${node.buoyancy>0?'+':''}${node.buoyancy}`, isOrb:true, col:node.buoyancy>10?C.green:node.buoyancy<-10?C.cyan:undefined},
          {l:'DEPTH',    v:`${node.depth.toFixed(2)} m`,                isOrb:true, col:C.cyan},
          {l:'BATTERY',  v:`${Math.floor(node.battery)}%`,              isOrb:true, col:node.battery>50?C.green:node.battery>20?C.accent:C.red},
          {l:'POS X',    v:node.x.toFixed(1)},
          {l:'POS Y',    v:node.y.toFixed(1)},
          {l:'SIM SPEED',v:`${simSpeed}×`},
          {l:'SIM TICK', v:String(simTick).padStart(6,'0')},
        ].map(({l,v,col,isOrb})=>(
          <div key={l} style={{display:'flex',justifyContent:'space-between',padding:'3px 0',borderBottom:`1px solid ${C.border}`}}>
            <span style={{color:C.textDim,fontSize:'9px',...mono}}>{l}</span>
            <span style={{color:col||C.text,fontSize:'10px',...(isOrb?orb:mono)}}>{v}</span>
          </div>
        ))}
      </div>
    </>
  );
}