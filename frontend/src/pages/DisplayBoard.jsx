import React, { useEffect, useState, useRef, useCallback } from 'react';
import axios from 'axios';
import { io } from 'socket.io-client';
import { useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';

import { API_BASE as api } from '../config';

const PRIORITY_META = {
  emergency: {
    label: 'EMERGENCY',
    icon: '🚨',
    card: 'bg-red-500/20 border-red-400/80 text-white',
    badge: 'bg-red-500 text-white',
    pill: 'bg-red-500/25 text-red-200 border border-red-400/50'
  },
  elderly: {
    label: 'ELDERLY',
    icon: '⭐',
    card: 'bg-amber-500/20 border-amber-400/80 text-white',
    badge: 'bg-amber-400 text-slate-950',
    pill: 'bg-amber-400/25 text-amber-200 border border-amber-400/50'
  },
  normal: {
    label: 'NORMAL',
    icon: '',
    card: 'bg-white/10 border-white/15 text-white',
    badge: 'bg-teal-400/20 text-teal-200',
    pill: 'bg-white/10 text-teal-200 border border-white/15'
  }
};

function formatToken(num, code) {
  const padded = String(num).padStart(2, '0');
  return code ? `${code.toUpperCase()}-${padded}` : `#${padded}`;
}

export default function DisplayBoard() {
  const { deptId: paramDeptId } = useParams();
  const [hospitals, setHospitals]       = useState([]);
  const [depts, setDepts]               = useState([]);
  const [selHospital, setSelHospital]   = useState('');
  const [deptId, setDeptId]             = useState(paramDeptId || '');
  const [deptInfo, setDeptInfo]         = useState(null);
  const [hospitalName, setHospitalName] = useState('');
  const [activeList, setActiveList]     = useState([]);
  const [waitingList, setWaitingList]   = useState([]);
  const [recentList, setRecentList]     = useState([]);
  const [stats, setStats]               = useState({
    waitingCount: 0,
    activeCount: 0,
    doneCount: 0,
    skippedCount: 0,
    avgServiceSeconds: 300,
    nextEtaMinutes: 0
  });
  const [time, setTime]                 = useState(new Date());
  const [liveStatus, setLiveStatus]     = useState('connecting'); // live | sync | offline
  const [soundOn, setSoundOn]           = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [flashKey, setFlashKey]         = useState(0);
  const [lastUpdated, setLastUpdated]   = useState(null);
  const lastCalledRef                   = useRef(null);
  const soundOnRef                      = useRef(false);
  const deptNameRef                     = useRef('');

  useEffect(() => { soundOnRef.current = soundOn; }, [soundOn]);
  useEffect(() => { deptNameRef.current = deptInfo?.name || ''; }, [deptInfo]);

  // Live clock
  useEffect(() => {
    const id = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // Track fullscreen changes
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const announceToken = useCallback((tokenNumber, counter) => {
    if (!soundOnRef.current) return;
    // Two-tone hospital chime (Web Audio API)
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const notes = [659.25, 880]; // E5 -> A5
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.22);
        gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.22);
        gain.gain.exponentialRampToValueAtTime(0.28, ctx.currentTime + i * 0.22 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.22 + 0.65);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.22);
        osc.stop(ctx.currentTime + i * 0.22 + 0.7);
      });
    } catch {}

    // Spoken announcement (Web Speech API)
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const deptLabel = deptNameRef.current ? `${deptNameRef.current} ` : '';
        const text = `Token number ${tokenNumber}, please proceed to ${counter || 'the counter'}. ${deptLabel}`;
        const u = new SpeechSynthesisUtterance(text);
        u.rate = 0.92;
        u.pitch = 1;
        setTimeout(() => window.speechSynthesis.speak(u), 550);
      }
    } catch {}
  }, []);

  const fetchDisplay = useCallback(async (targetDeptId) => {
    if (!targetDeptId) return;
    try {
      const r = await axios.get(`${api}/api/public/dept/${targetDeptId}/display`);
      const d = r.data;
      if (!d) return;

      const dept = d.dept || null;
      const nextActive = Array.isArray(d.active)
        ? d.active
        : (d.tokens || []).filter(t => t.status === 'active');
      const nextWaiting = Array.isArray(d.waiting)
        ? d.waiting
        : (d.tokens || []).filter(t => t.status === 'waiting');
      const nextRecent = Array.isArray(d.recent) ? d.recent : [];

      setDeptInfo(dept);
      if (d.hospital?.name) setHospitalName(d.hospital.name);
      setActiveList(nextActive);
      setWaitingList(nextWaiting);
      setRecentList(nextRecent);
      if (d.stats) {
        setStats(d.stats);
      } else {
        setStats({
          waitingCount: nextWaiting.length,
          activeCount: nextActive.length,
          doneCount: nextRecent.length,
          skippedCount: 0,
          avgServiceSeconds: dept?.avgServiceSeconds || 300,
          nextEtaMinutes: nextWaiting.length ? Math.ceil((dept?.avgServiceSeconds || 300) / 60) : 0
        });
      }
      setLastUpdated(new Date());
      setLiveStatus(prev => (prev === 'live' ? 'live' : 'sync'));

      // Detect newly called active token (even when updated via polling!)
      const top = nextActive[0];
      if (top) {
        const sig = `${targetDeptId}:${top.tokenNumber}:${top.calledAt || ''}:${top.assignedCounter || ''}`;
        if (lastCalledRef.current && lastCalledRef.current !== sig) {
          setFlashKey(k => k + 1);
          announceToken(top.tokenNumber, top.assignedCounter);
        }
        lastCalledRef.current = sig;
      } else {
        lastCalledRef.current = `${targetDeptId}:none`;
      }
    } catch {
      setLiveStatus('offline');
    }
  }, [announceToken]);

  // Load hospitals on mount
  useEffect(() => {
    axios.get(`${api}/api/public/hospitals`).then(r => {
      const list = r.data || [];
      setHospitals(list);
      if (list.length) {
        setSelHospital(list[0]._id);
        setHospitalName(list[0].name);
      }
    }).catch(() => {});
  }, []);

  // Load departments when hospital changes
  useEffect(() => {
    if (!selHospital) return;
    const h = hospitals.find(x => x._id === selHospital);
    if (h) setHospitalName(h.name);
    axios.get(`${api}/api/public/hospitals/${selHospital}/departments`).then(r => {
      const list = r.data || [];
      setDepts(list);
      if (paramDeptId && list.some(d => d._id === paramDeptId)) {
        setDeptId(paramDeptId);
      } else if (!paramDeptId && list.length) {
        setDeptId(prev => (list.some(d => d._id === prev) ? prev : list[0]._id));
      }
    }).catch(() => {});
  }, [selHospital, paramDeptId, hospitals]);

  // Real-time Socket.io + reliable 5s polling fallback (for Vercel serverless)
  useEffect(() => {
    if (!deptId) return;
    lastCalledRef.current = null;
    fetchDisplay(deptId);

    const pollId = setInterval(() => fetchDisplay(deptId), 5000);

    const sock = io(api || undefined, {
      transports: ['websocket'],
      reconnectionAttempts: 5,
      timeout: 5000
    });

    sock.on('connect', () => {
      setLiveStatus('live');
      sock.emit('join-dept', deptId);
    });
    sock.on('disconnect', () => setLiveStatus('sync'));
    sock.on('connect_error', () => setLiveStatus('sync'));
    sock.on('call-token', ({ tokenNumber, counter }) => {
      setFlashKey(k => k + 1);
      announceToken(tokenNumber, counter);
      fetchDisplay(deptId);
    });
    sock.on('queue-updated', () => fetchDisplay(deptId));

    return () => {
      clearInterval(pollId);
      sock.disconnect();
    };
  }, [deptId, fetchDisplay, announceToken]);

  function toggleSound() {
    const next = !soundOn;
    setSoundOn(next);
    soundOnRef.current = next;
    if (next) {
      // Unlock audio with a short confirmation tone
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const ctx = new AudioCtx();
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.setValueAtTime(784, ctx.currentTime);
        g.gain.setValueAtTime(0.18, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        o.connect(g);
        g.connect(ctx.destination);
        o.start();
        o.stop(ctx.currentTime + 0.26);
      } catch {}
    }
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  const primaryActive = activeList[0] || null;
  const secondaryActive = activeList.slice(1, 4);
  const upNext = waitingList[0] || null;
  const queueRest = waitingList.slice(1, 7);
  const hasEmergency = activeList.some(t => t.priority === 'emergency') || waitingList.some(t => t.priority === 'emergency');
  const avgMin = Math.max(1, Math.ceil((stats.avgServiceSeconds || 300) / 60));
  const statusBadge =
    liveStatus === 'live'
      ? { text: 'LIVE', dot: 'bg-emerald-400 animate-pulse', cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40' }
      : liveStatus === 'sync'
        ? { text: 'AUTO-SYNC', dot: 'bg-teal-300 animate-pulse', cls: 'bg-teal-500/20 text-teal-100 border-teal-300/40' }
        : { text: 'RECONNECTING', dot: 'bg-amber-400 animate-pulse', cls: 'bg-amber-500/20 text-amber-200 border-amber-400/40' };

  const patientUrl = typeof window !== 'undefined' ? `${window.location.origin}/patient` : '/patient';

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-teal-950 to-slate-900 text-white flex flex-col overflow-x-hidden select-none">

      {/* ── Top TV Header ─────────────────────────────────────────────────────── */}
      <header className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 bg-black/30 backdrop-blur-md border-b border-white/10">
        <div className="flex items-center gap-4 min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-400 to-emerald-500 flex items-center justify-center text-xl shadow-lg shadow-teal-500/25">
              🏥
            </div>
            <div>
              <div className="text-lg font-extrabold tracking-tight leading-none">
                {hospitalName || 'HQS Hospital'}
              </div>
              <div className="text-[11px] text-teal-300/90 uppercase tracking-widest mt-0.5 font-semibold">
                {deptInfo?.name ? `${deptInfo.name} · Queue Display` : 'Live Queue Display'}
              </div>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-2 pl-4 border-l border-white/15">
            {hospitals.length > 1 && (
              <select
                className="bg-white/10 hover:bg-white/15 border border-white/20 text-white rounded-lg px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-teal-400"
                value={selHospital}
                onChange={e => setSelHospital(e.target.value)}
              >
                {hospitals.map(h => (
                  <option key={h._id} value={h._id} className="text-gray-900">{h.name}</option>
                ))}
              </select>
            )}
            {depts.length > 0 && (
              <select
                className="bg-white/10 hover:bg-white/15 border border-white/20 text-white rounded-lg px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-teal-400 font-medium"
                value={deptId}
                onChange={e => setDeptId(e.target.value)}
              >
                {depts.map(d => (
                  <option key={d._id} value={d._id} className="text-gray-900">{d.name}</option>
                ))}
              </select>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Live indicator */}
          <span className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold tracking-wider border ${statusBadge.cls}`}>
            <span className={`w-2 h-2 rounded-full ${statusBadge.dot}`} />
            {statusBadge.text}
          </span>

          {/* Audio/Voice toggle */}
          <button
            onClick={toggleSound}
            title="Enable chime and spoken token announcements"
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
              soundOn
                ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                : 'bg-white/10 border-white/20 text-white/80 hover:bg-white/15'
            }`}
          >
            {soundOn ? '🔊 Voice ON' : '🔇 Sound OFF'}
          </button>

          {/* Fullscreen toggle */}
          <button
            onClick={toggleFullscreen}
            title="Toggle fullscreen TV mode"
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/10 border border-white/20 text-white/85 hover:bg-white/15 transition"
          >
            {isFullscreen ? '⤓ Exit FS' : '⛶ TV Mode'}
          </button>

          {/* Clock */}
          <div className="text-right pl-3 border-l border-white/15">
            <div className="text-2xl font-mono font-extrabold leading-none tracking-tight text-white">
              {time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </div>
            <div className="text-[11px] text-teal-300 mt-1 font-medium">
              {time.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
            </div>
          </div>
        </div>
      </header>

      {/* Emergency Banner */}
      {hasEmergency && (
        <div className="bg-red-600/90 border-b border-red-400/60 px-6 py-2 text-center text-sm font-bold tracking-wide flex items-center justify-center gap-2">
          <span className="animate-pulse">🚨</span>
          <span>EMERGENCY PRIORITY ACTIVE — Critical cases are called immediately ahead of the regular queue.</span>
        </div>
      )}

      {/* ── Main Signage Content ──────────────────────────────────────────────── */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 p-5 lg:p-6 max-w-[1600px] w-full mx-auto">

        {/* LEFT COLUMN (7 cols): NOW SERVING + Active Counters + Stats */}
        <section className="lg:col-span-7 flex flex-col gap-5">

          {/* Hero NOW SERVING Card */}
          <div
            key={flashKey}
            className={`flex-1 min-h-[300px] rounded-3xl p-8 flex flex-col items-center justify-center text-center border relative overflow-hidden ${
              primaryActive?.priority === 'emergency'
                ? 'bg-gradient-to-br from-red-950/90 via-red-900/70 to-slate-900/90 border-red-400/70 hqs-call-glow'
                : primaryActive
                  ? 'bg-gradient-to-br from-teal-900/80 via-emerald-950/70 to-slate-900/90 border-emerald-400/60 hqs-call-glow'
                  : 'bg-white/[0.06] border-white/15'
            } backdrop-blur-md shadow-2xl`}
          >
            {/* Subtle top accent bar */}
            <div className={`absolute top-0 left-0 right-0 h-1.5 ${
              primaryActive?.priority === 'emergency'
                ? 'bg-gradient-to-r from-red-500 via-rose-400 to-red-500'
                : primaryActive
                  ? 'bg-gradient-to-r from-teal-400 via-emerald-400 to-cyan-400'
                  : 'bg-white/10'
            }`} />

            <div className="flex items-center gap-2.5 mb-2">
              <span className={`w-2.5 h-2.5 rounded-full ${primaryActive ? 'bg-emerald-400 animate-ping' : 'bg-white/30'}`} />
              <span className="text-sm md:text-base font-bold uppercase tracking-[0.25em] text-teal-200">
                Now Serving · Present Token
              </span>
            </div>

            {primaryActive ? (
              <>
                {primaryActive.priority !== 'normal' && (
                  <span className={`mt-2 px-4 py-1 rounded-full text-xs font-extrabold tracking-widest ${PRIORITY_META[primaryActive.priority].badge}`}>
                    {PRIORITY_META[primaryActive.priority].icon} {PRIORITY_META[primaryActive.priority].label}
                  </span>
                )}

                <div className="text-[110px] sm:text-[140px] xl:text-[160px] font-black leading-none tracking-tight text-white drop-shadow-[0_8px_30px_rgba(16,185,129,0.35)] my-2 font-mono">
                  {formatToken(primaryActive.tokenNumber, deptInfo?.code)}
                </div>

                <div className="mt-2 inline-flex items-center gap-3 bg-emerald-500 text-slate-950 px-8 py-3 rounded-2xl text-xl md:text-2xl font-black shadow-lg shadow-emerald-500/30 tracking-wide">
                  <span>→</span>
                  <span>{primaryActive.assignedCounter || 'Counter 1'}</span>
                </div>

                <div className="mt-4 text-sm text-teal-200/80 font-medium">
                  Please proceed immediately to <strong className="text-white">{primaryActive.assignedCounter || 'Counter 1'}</strong>
                </div>
              </>
            ) : (
              <>
                <div className="text-[96px] sm:text-[120px] font-black leading-none text-white/25 tracking-widest my-4 font-mono">
                  --
                </div>
                <div className="text-lg text-teal-200/80 font-medium">
                  {waitingList.length > 0
                    ? `Counter is ready — ${formatToken(waitingList[0].tokenNumber, deptInfo?.code)} will be called next`
                    : 'No active token right now · Queue is clear'}
                </div>
              </>
            )}

            {/* Additional active counters (if multi-counter serving simultaneously) */}
            {secondaryActive.length > 0 && (
              <div className="mt-6 pt-5 border-t border-white/15 w-full grid grid-cols-1 sm:grid-cols-3 gap-3">
                {secondaryActive.map(tok => {
                  const meta = PRIORITY_META[tok.priority] || PRIORITY_META.normal;
                  return (
                    <div key={tok._id} className={`rounded-2xl border px-4 py-3 flex items-center justify-between ${meta.card}`}>
                      <div className="text-left">
                        <div className="text-[11px] uppercase tracking-wider text-teal-200/80 font-semibold">
                          {tok.assignedCounter || 'Counter'}
                        </div>
                        <div className="text-2xl font-black font-mono">
                          {formatToken(tok.tokenNumber, deptInfo?.code)}
                        </div>
                      </div>
                      {tok.priority !== 'normal' && (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${meta.badge}`}>
                          {meta.label}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Live KPI Stats Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white/[0.07] border border-white/10 rounded-2xl p-4">
              <div className="text-xs text-teal-300 uppercase tracking-wider font-semibold">Waiting</div>
              <div className="text-3xl font-black mt-1 font-mono text-amber-300">{stats.waitingCount}</div>
            </div>
            <div className="bg-white/[0.07] border border-white/10 rounded-2xl p-4">
              <div className="text-xs text-teal-300 uppercase tracking-wider font-semibold">In Progress</div>
              <div className="text-3xl font-black mt-1 font-mono text-emerald-300">{stats.activeCount}</div>
            </div>
            <div className="bg-white/[0.07] border border-white/10 rounded-2xl p-4">
              <div className="text-xs text-teal-300 uppercase tracking-wider font-semibold">Served</div>
              <div className="text-3xl font-black mt-1 font-mono text-sky-300">{stats.doneCount}</div>
            </div>
            <div className="bg-white/[0.07] border border-white/10 rounded-2xl p-4">
              <div className="text-xs text-teal-300 uppercase tracking-wider font-semibold">Est. / Token</div>
              <div className="text-3xl font-black mt-1 font-mono text-white">~{avgMin}<span className="text-base font-semibold text-teal-300 ml-1">m</span></div>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN (5 cols): NEXT UP + WAITING QUEUE + RECENT + QR */}
        <aside className="lg:col-span-5 flex flex-col gap-5">

          {/* Up Next Highlight Card */}
          <div className="bg-white/[0.07] border border-white/15 rounded-3xl p-5 backdrop-blur-md">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-[0.2em] text-amber-300">
                ⏭ Next In Queue
              </span>
              {upNext && (
                <span className="text-xs text-teal-200 font-medium">
                  Est. wait ~{stats.nextEtaMinutes || avgMin} min
                </span>
              )}
            </div>

            {upNext ? (
              <div className={`rounded-2xl border-2 p-4 flex items-center justify-between ${
                upNext.priority === 'emergency'
                  ? 'bg-red-500/20 border-red-400'
                  : upNext.priority === 'elderly'
                    ? 'bg-amber-500/20 border-amber-400'
                    : 'bg-teal-500/15 border-teal-400/60'
              }`}>
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-widest text-white/75">Up Next</div>
                  <div className="text-4xl font-black font-mono tracking-tight text-white mt-0.5">
                    {formatToken(upNext.tokenNumber, deptInfo?.code)}
                  </div>
                </div>
                <div className="text-right">
                  {upNext.priority !== 'normal' ? (
                    <span className={`inline-block px-3 py-1 rounded-full text-xs font-extrabold ${PRIORITY_META[upNext.priority].badge}`}>
                      {PRIORITY_META[upNext.priority].icon} {PRIORITY_META[upNext.priority].label}
                    </span>
                  ) : (
                    <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-white/15 text-teal-100">
                      Please get ready
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-white/20 p-5 text-center text-teal-200/70 text-sm">
                No tokens waiting in queue
              </div>
            )}

            {/* Upcoming waiting list */}
            {queueRest.length > 0 && (
              <div className="mt-4 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-widest text-teal-300/80 px-1">
                  Following Tokens ({waitingList.length - 1} more)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {queueRest.map((t, idx) => {
                    const meta = PRIORITY_META[t.priority] || PRIORITY_META.normal;
                    const estMin = (idx + 2) * avgMin;
                    return (
                      <div
                        key={t._id}
                        className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between ${meta.card}`}
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="text-lg font-black font-mono">
                            {formatToken(t.tokenNumber, deptInfo?.code)}
                          </span>
                          {t.priority !== 'normal' && (
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${meta.badge}`}>
                              {meta.icon} {meta.label}
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-teal-200/80 font-mono">~{estMin}m</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Recently Served + Scan QR */}
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
            <div className="sm:col-span-3 bg-white/[0.06] border border-white/10 rounded-2xl p-4 flex flex-col justify-between">
              <div className="text-xs font-bold uppercase tracking-widest text-teal-300 mb-3">
                ✓ Recently Called
              </div>
              {recentList.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {recentList.map(t => (
                    <span
                      key={t._id}
                      className="inline-flex items-center gap-1.5 bg-white/10 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-white/90"
                    >
                      <span>{formatToken(t.tokenNumber, deptInfo?.code)}</span>
                      {t.assignedCounter && (
                        <span className="text-teal-300 font-sans font-normal">· {t.assignedCounter}</span>
                      )}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-teal-200/60">No tokens served yet today</div>
              )}
              {lastUpdated && (
                <div className="text-[10px] text-teal-300/60 mt-3">
                  Synced {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </div>
              )}
            </div>

            <div className="sm:col-span-2 bg-white rounded-2xl p-3.5 text-slate-900 flex flex-col items-center justify-center text-center shadow-lg">
              <QRCodeSVG value={patientUrl} size={82} />
              <div className="text-[11px] font-extrabold text-teal-800 mt-2 leading-tight">
                Scan to Book Token
              </div>
              <div className="text-[10px] text-slate-500">or check live status</div>
            </div>
          </div>

          {/* Mobile department switcher */}
          <div className="flex md:hidden gap-2">
            {hospitals.length > 1 && (
              <select
                className="flex-1 bg-white/10 border border-white/20 text-white rounded-lg px-3 py-2 text-sm"
                value={selHospital}
                onChange={e => setSelHospital(e.target.value)}
              >
                {hospitals.map(h => (
                  <option key={h._id} value={h._id} className="text-gray-900">{h.name}</option>
                ))}
              </select>
            )}
            {depts.length > 0 && (
              <select
                className="flex-1 bg-white/10 border border-white/20 text-white rounded-lg px-3 py-2 text-sm"
                value={deptId}
                onChange={e => setDeptId(e.target.value)}
              >
                {depts.map(d => (
                  <option key={d._id} value={d._id} className="text-gray-900">{d.name}</option>
                ))}
              </select>
            )}
          </div>
        </aside>
      </main>

      {/* ── Bottom Hospital Ticker Bar ────────────────────────────────────────── */}
      <footer className="bg-black/40 border-t border-white/10 py-2.5 overflow-hidden">
        <div className="hqs-marquee-track text-xs text-teal-200 font-medium tracking-wide">
          <span className="px-8">
            🏥 Welcome to {hospitalName || 'City General Hospital'} · Please keep your token ready and proceed promptly when your number appears on the screen · Emergency and elderly priority cases are called first · Scan the QR code to book or track your token from your phone · Thank you for your patience.
          </span>
          <span className="px-8">
            🏥 Welcome to {hospitalName || 'City General Hospital'} · Please keep your token ready and proceed promptly when your number appears on the screen · Emergency and elderly priority cases are called first · Scan the QR code to book or track your token from your phone · Thank you for your patience.
          </span>
        </div>
      </footer>
    </div>
  );
}
