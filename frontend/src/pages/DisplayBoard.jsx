import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { io } from 'socket.io-client';
import { useParams } from 'react-router-dom';

import { API_BASE as api } from '../config';

export default function DisplayBoard() {
  const { deptId: paramDeptId } = useParams();
  const [hospitals, setHospitals] = useState([]);
  const [depts, setDepts]         = useState([]);
  const [selHospital, setSelHospital] = useState('');
  const [deptId, setDeptId]       = useState(paramDeptId || '');
  const [active, setActive]       = useState(null);   // { tokenNumber, counter }
  const [waiting, setWaiting]     = useState([]);
  const [deptName, setDeptName]   = useState('');
  const [time, setTime]           = useState(new Date());

  // Live clock
  useEffect(() => {
    const id = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // Load hospitals on mount
  useEffect(() => {
    axios.get(`${api}/api/public/hospitals`).then(r => {
      setHospitals(r.data);
      if (r.data.length) setSelHospital(r.data[0]._id);
    }).catch(() => {});
  }, []);

  // Load depts when hospital changes
  useEffect(() => {
    if (!selHospital) return;
    axios.get(`${api}/api/public/hospitals/${selHospital}/departments`).then(r => {
      setDepts(r.data);
      if (!paramDeptId && r.data.length) setDeptId(r.data[0]._id);
    }).catch(() => {});
  }, [selHospital]);

  // Socket + queue fetch when deptId changes
  useEffect(() => {
    if (!deptId) return;
    fetchDisplay();
    const sock = io(api || undefined, { transports: ['websocket'] });
    sock.emit('join-dept', deptId);
    sock.on('call-token', ({ tokenNumber, counter }) => {
      setActive({ tokenNumber, counter });
      // Chime
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.connect(g); g.connect(ctx.destination);
        o.frequency.setValueAtTime(880, ctx.currentTime);
        g.gain.setValueAtTime(0.3, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
        o.start(); o.stop(ctx.currentTime + 0.8);
      } catch {}
    });
    sock.on('queue-updated', fetchDisplay);
    return () => sock.disconnect();
  }, [deptId]);

  async function fetchDisplay() {
    if (!deptId) return;
    try {
      const r = await axios.get(`${api}/api/public/dept/${deptId}/display`);
      if (r.data) {
        setDeptName(r.data.dept?.name || '');
        const tokens = r.data.tokens || [];
        const act = tokens.find(t => t.status === 'active');
        if (act) setActive({ tokenNumber: act.tokenNumber, counter: act.assignedCounter });
        setWaiting(tokens.filter(t => t.status === 'waiting').slice(0, 6));
      }
    } catch {}
  }

  const priorityColor = (p) =>
    p === 'emergency' ? 'border-red-400 text-red-700 bg-red-50'
    : p === 'elderly'  ? 'border-amber-400 text-amber-700 bg-amber-50'
    : 'border-gray-200 text-gray-700 bg-white';

  return (
    <div className="min-h-screen bg-gradient-to-br from-teal-900 to-teal-700 text-white flex flex-col">

      {/* Header */}
      <header className="flex items-center justify-between px-8 py-4 bg-teal-950/40">
        <div className="flex items-center gap-4">
          <span className="text-2xl font-bold">🏥 HQS</span>
          {hospitals.length > 0 && (
            <select
              className="bg-white/10 border border-white/20 text-white rounded px-3 py-1 text-sm"
              value={selHospital} onChange={e => setSelHospital(e.target.value)}
            >
              {hospitals.map(h => <option key={h._id} value={h._id} className="text-gray-800">{h.name}</option>)}
            </select>
          )}
          {depts.length > 0 && (
            <select
              className="bg-white/10 border border-white/20 text-white rounded px-3 py-1 text-sm"
              value={deptId} onChange={e => setDeptId(e.target.value)}
            >
              {depts.map(d => <option key={d._id} value={d._id} className="text-gray-800">{d.name}</option>)}
            </select>
          )}
          {deptName && <span className="text-teal-200 text-sm font-medium">· {deptName}</span>}
        </div>
        <div className="text-right">
          <div className="text-2xl font-mono font-bold">
            {time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </div>
          <div className="text-teal-300 text-xs">{time.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-8 py-6 gap-8">

        {/* Now Serving */}
        <div className="w-full max-w-3xl bg-white/10 backdrop-blur rounded-2xl p-10 text-center shadow-xl border border-white/20">
          <div className="text-teal-300 text-sm uppercase tracking-widest font-semibold mb-2">Now Serving</div>
          <div className="text-[120px] font-extrabold leading-none text-white drop-shadow-lg">
            {active?.tokenNumber ?? '--'}
          </div>
          {active?.counter && (
            <div className="mt-3 inline-block bg-accent text-white px-6 py-2 rounded-full text-lg font-bold shadow">
              {active.counter}
            </div>
          )}
          {!active && (
            <div className="text-teal-300 text-sm mt-2">Waiting for next token to be called…</div>
          )}
        </div>

        {/* Waiting Queue */}
        <div className="w-full max-w-3xl">
          <div className="text-teal-200 text-sm uppercase tracking-widest mb-3 text-center font-semibold">Next In Queue</div>
          <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
            {waiting.length === 0 && (
              <div className="col-span-6 text-center text-teal-300 text-sm py-4">Queue is empty</div>
            )}
            {waiting.map(t => (
              <div
                key={t._id}
                className={`rounded-xl border-2 p-4 text-center shadow ${priorityColor(t.priority)}`}
              >
                <div className="text-2xl font-bold">{t.tokenNumber}</div>
                {t.priority !== 'normal' && (
                  <div className="text-xs capitalize mt-1 font-medium">{t.priority}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      </main>

      <footer className="text-center text-teal-400 text-xs py-3">
        Please wait for your token number to appear · Follow staff instructions
      </footer>
    </div>
  );
}
