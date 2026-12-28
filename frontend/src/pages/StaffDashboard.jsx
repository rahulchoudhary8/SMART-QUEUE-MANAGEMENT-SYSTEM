import React, { useEffect, useState, useRef } from 'react';
import axios from 'axios';
import { io } from 'socket.io-client';
import { useNavigate } from 'react-router-dom';
import CallModal from '../components/CallModal';
import Toast from '../components/Toast';

import { API_BASE as API } from '../config';

function getStaff() {
  try { return JSON.parse(localStorage.getItem('hqs_staff') || 'null'); } catch { return null; }
}
function authHeader() {
  return { Authorization: `Bearer ${localStorage.getItem('hqs_token')}` };
}

const PRIORITY_ORDER = { emergency: 0, elderly: 1, normal: 2 };

const priorityStyle = {
  emergency: { row: 'bg-red-50 border-l-4 border-red-500',   badge: 'bg-red-600 text-white',    icon: '🚨' },
  elderly:   { row: 'bg-amber-50 border-l-4 border-amber-400', badge: 'bg-amber-500 text-white', icon: '👴' },
  normal:    { row: '',                                          badge: 'bg-gray-100 text-gray-600', icon: '' },
};

const statusBadge = {
  waiting: 'bg-yellow-100 text-yellow-700',
  active:  'bg-green-100 text-green-700 font-semibold',
  done:    'bg-blue-100 text-blue-600',
  skipped: 'bg-red-100 text-red-500',
};

function sortQueue(queue) {
  const STATUS_ORDER = { active: 0, waiting: 1, done: 2, skipped: 3 };
  return [...queue].sort((a, b) => {
    const so = (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
    if (so !== 0) return so;
    if (a.status === 'waiting' && b.status === 'waiting') {
      const po = (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9);
      if (po !== 0) return po;
    }
    return a.tokenNumber - b.tokenNumber;
  });
}

export default function StaffDashboard() {
  const nav   = useNavigate();
  const staff = getStaff();

  const [depts, setDepts]         = useState([]);
  const [deptId, setDeptId]       = useState(staff?.deptId || '');
  const [queue, setQueue]         = useState([]);
  const [summary, setSummary]     = useState(null);
  const [filter, setFilter]       = useState('all');
  const [callModal, setCallModal] = useState({ open: false, token: null, counter: null });
  const [toast, setToast]         = useState({ show: false, msg: '', type: 'info' });
  const [calling, setCalling]     = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);

  // Keep a ref to current deptId so socket callbacks always have the latest value
  const deptIdRef = useRef(deptId);
  const sockRef   = useRef(null);

  const showToast = (msg, type = 'info') => setToast({ show: true, msg, type });

  // ── Core fetch function — reads deptId from ref so it's always fresh ──────
  async function fetchQueue(id) {
    const target = id ?? deptIdRef.current;
    if (!target) return;
    try {
      const [qRes, sRes] = await Promise.all([
        axios.get(`${API}/api/dept/${target}/queue`,   { headers: authHeader() }),
        axios.get(`${API}/api/dept/${target}/summary`, { headers: authHeader() }),
      ]);
      setQueue(qRes.data);
      setSummary(sRes.data);
      setLastUpdated(new Date());
    } catch (e) {
      if (e?.response?.status === 401) nav('/staff/login');
    }
  }

  // ── Load departments on mount ─────────────────────────────────────────────
  useEffect(() => {
    if (!localStorage.getItem('hqs_token')) { nav('/staff/login'); return; }
    axios.get(`${API}/api/public/hospitals`)
      .then(r => {
        const hId = r.data[0]?._id;
        if (!hId) return null;
        return axios.get(`${API}/api/public/hospitals/${hId}/departments`);
      })
      .then(r => {
        if (!r?.data?.length) return;
        setDepts(r.data);
        // If no deptId set yet, pick staff's assigned dept or first one
        if (!deptIdRef.current) {
          const assigned = staff?.deptId && r.data.find(d => d._id === staff.deptId);
          const pick = assigned ? staff.deptId : r.data[0]._id;
          setDeptId(pick);
          deptIdRef.current = pick;
        }
      })
      .catch(() => {});
  }, []); // eslint-disable-line

  // ── Socket setup — runs whenever deptId changes ───────────────────────────
  useEffect(() => {
    if (!deptId) return;
    deptIdRef.current = deptId;

    // Clean up old socket + interval
    if (sockRef.current) sockRef.current.disconnect();

    // Initial fetch for this dept
    fetchQueue(deptId);

    // Connect socket
    const sock = io(API || undefined, { transports: ['websocket'], reconnectionAttempts: 5 });
    sockRef.current = sock;

    sock.on('connect', () => {
      sock.emit('join-dept', deptId);
    });

    sock.on('queue-updated', () => {
      fetchQueue(deptId);
    });

    sock.on('call-token', ({ tokenNumber, counter }) => {
      showToast(`📢 Token ${tokenNumber} called → ${counter}`, 'info');
      fetchQueue(deptId);
    });

    sock.on('disconnect', () => {
      // Socket will auto-reconnect; fetchQueue via interval covers the gap
    });

    // Polling fallback every 10 seconds
    const intervalId = setInterval(() => fetchQueue(deptId), 10000);

    return () => {
      sock.disconnect();
      clearInterval(intervalId);
    };
  }, [deptId]); // eslint-disable-line

  // ── Manual refresh button ─────────────────────────────────────────────────
  async function handleRefresh() {
    setRefreshing(true);
    await fetchQueue(deptIdRef.current);
    setRefreshing(false);
  }

  // ── Call next token ───────────────────────────────────────────────────────
  async function callNext() {
    setCalling(true);
    try {
      const res = await axios.post(
        `${API}/api/dept/${deptId}/staff/call`,
        { counterLabel: staff?.counterLabel || 'Counter 1' },
        { headers: authHeader() }
      );
      if (res.data.success) {
        setCallModal({ open: true, token: res.data.token, counter: res.data.counter });
        fetchQueue(deptId);
      } else {
        showToast('No waiting tokens in this department.', 'info');
      }
    } catch {
      showToast('Error calling next token.', 'error');
    } finally {
      setCalling(false);
    }
  }

  // ── Mark done / skip ──────────────────────────────────────────────────────
  async function markToken(tokenNumber, action) {
    try {
      await axios.post(
        `${API}/api/dept/${deptId}/staff/mark`,
        { tokenNumber, action },
        { headers: authHeader() }
      );
      showToast(action === 'done' ? '✅ Marked as done.' : '⏭ Token skipped.', 'success');
      fetchQueue(deptId);
    } catch {
      showToast('Action failed. Try again.', 'error');
    }
  }

  function logout() {
    if (sockRef.current) sockRef.current.disconnect();
    localStorage.removeItem('hqs_token');
    localStorage.removeItem('hqs_staff');
    nav('/staff/login');
  }

  // ── Derived data ──────────────────────────────────────────────────────────
  const sorted   = sortQueue(queue);
  const filtered = sorted.filter(t => filter === 'all' || t.status === filter);
  const nextUp   = sorted.find(t => t.status === 'waiting');

  const emergencyCount = queue.filter(t => t.status === 'waiting' && t.priority === 'emergency').length;
  const elderlyCount   = queue.filter(t => t.status === 'waiting' && t.priority === 'elderly').length;
  const activeDept     = depts.find(d => d._id === deptId);

  return (
    <div className="min-h-screen bg-gray-50">

      {/* ── Navbar ── */}
      <nav className="bg-primary text-white px-6 py-3 flex items-center justify-between shadow">
        <div className="flex items-center gap-3">
          <span className="text-xl font-bold">🏥 HQS</span>
          <span className="text-sm opacity-70">Staff Dashboard</span>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span className="opacity-80">
            👤 {staff?.name}
            {staff?.counterLabel && <span className="ml-1 opacity-70">· {staff.counterLabel}</span>}
            <span className="ml-2 capitalize bg-white/20 px-2 py-0.5 rounded-full text-xs">{staff?.role}</span>
          </span>
          {staff?.role === 'admin' && (
            <a href="/admin" className="bg-white/20 px-3 py-1 rounded hover:bg-white/30">Admin Panel</a>
          )}
          <button onClick={logout} className="bg-white/20 px-3 py-1 rounded hover:bg-white/30">Logout</button>
        </div>
      </nav>

      <div className="max-w-7xl mx-auto px-4 py-5">

        {/* ── Department Tabs ── */}
        <div className="flex items-center gap-3 mb-5 flex-wrap">
          <span className="text-sm text-gray-500 font-medium">Dept:</span>
          {depts.map(d => (
            <button
              key={d._id}
              onClick={() => setDeptId(d._id)}
              className={`px-4 py-1.5 rounded-full text-sm font-medium border transition-all ${
                deptId === d._id
                  ? 'bg-primary text-white border-primary shadow'
                  : 'text-gray-600 border-gray-300 hover:border-primary bg-white'
              }`}
            >{d.name}</button>
          ))}
          {activeDept && (
            <a href={`/display/${deptId}`} target="_blank"
               className="ml-auto text-xs text-primary underline">📺 Display Board ↗</a>
          )}
        </div>

        {/* ── Priority Alert Banner ── */}
        {(emergencyCount > 0 || elderlyCount > 0) && (
          <div className="flex gap-3 mb-4 flex-wrap">
            {emergencyCount > 0 && (
              <div className="flex items-center gap-2 bg-red-600 text-white px-4 py-2 rounded-lg text-sm font-semibold animate-pulse shadow">
                🚨 {emergencyCount} Emergency patient{emergencyCount > 1 ? 's' : ''} waiting — call next immediately
              </div>
            )}
            {elderlyCount > 0 && (
              <div className="flex items-center gap-2 bg-amber-500 text-white px-4 py-2 rounded-lg text-sm font-semibold shadow">
                👴 {elderlyCount} Elderly patient{elderlyCount > 1 ? 's' : ''} in queue
              </div>
            )}
          </div>
        )}

        {/* ── Summary Cards ── */}
        {summary && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
            {[
              { label: 'Waiting',   value: summary.waiting,                color: 'text-amber-600' },
              { label: 'Active',    value: summary.active,                 color: 'text-green-600' },
              { label: 'Done',      value: summary.done,                   color: 'text-blue-600'  },
              { label: 'Skipped',   value: summary.skipped,                color: 'text-red-500'   },
              { label: 'Est. Wait', value: `~${summary.etaMinutes || 0}m`, color: 'text-primary'   },
            ].map(c => (
              <div key={c.label} className="bg-white rounded-xl shadow p-3 text-center">
                <div className={`text-3xl font-bold ${c.color}`}>{c.value}</div>
                <div className="text-xs text-gray-500 mt-1">{c.label}</div>
              </div>
            ))}
          </div>
        )}

        {/* ── Action Bar ── */}
        <div className="flex items-center gap-3 mb-4 flex-wrap">
          {/* Call Next */}
          <button
            onClick={callNext}
            disabled={calling}
            className="bg-accent text-white px-6 py-3 rounded-xl shadow font-semibold text-sm hover:shadow-md disabled:opacity-60 flex items-center gap-2"
          >
            📢 {calling ? 'Calling…' : `Call Next${staff?.counterLabel ? ` (${staff.counterLabel})` : ''}`}
          </button>

          {/* Who's next preview */}
          {nextUp && (
            <div className={`flex items-center gap-2 px-4 py-2 rounded-xl border text-sm ${
              nextUp.priority === 'emergency' ? 'border-red-400 bg-red-50 text-red-700'
              : nextUp.priority === 'elderly' ? 'border-amber-400 bg-amber-50 text-amber-700'
              : 'border-gray-200 bg-white text-gray-600'
            }`}>
              {priorityStyle[nextUp.priority]?.icon} Next:&nbsp;
              <strong>Token {nextUp.tokenNumber}</strong>
              &nbsp;<span className="capitalize">({nextUp.priority})</span>
              &nbsp;·&nbsp;{nextUp.patientName}
            </div>
          )}

          {/* Refresh button */}
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="ml-auto px-4 py-2.5 rounded-xl border bg-white text-gray-600 text-sm hover:bg-gray-50 disabled:opacity-50 flex items-center gap-1"
          >
            <span className={refreshing ? 'animate-spin inline-block' : ''}>↺</span>
            {refreshing ? ' Refreshing…' : ' Refresh'}
          </button>

          {lastUpdated && (
            <span className="text-xs text-gray-400">
              Updated {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
          )}
        </div>

        {/* ── Priority Legend ── */}
        <div className="flex gap-4 mb-3 text-xs text-gray-400 flex-wrap">
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-red-500 inline-block"></span>Emergency (highest priority)</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-400 inline-block"></span>Elderly</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-gray-300 inline-block"></span>Normal</span>
          <span className="ml-auto text-gray-300">Auto-refreshes every 10s</span>
        </div>

        {/* ── Filter Tabs ── */}
        <div className="flex gap-2 mb-3 flex-wrap">
          {['all', 'waiting', 'active', 'done', 'skipped'].map(f => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1 rounded-full text-xs capitalize border transition-all ${
                filter === f
                  ? 'bg-primary text-white border-primary'
                  : 'text-gray-600 border-gray-300 hover:border-primary bg-white'
              }`}
            >
              {f === 'all' ? `all (${queue.length})` : `${f} (${summary?.[f] ?? 0})`}
            </button>
          ))}
        </div>

        {/* ── Queue Table ── */}
        <div className="bg-white rounded-xl shadow overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
              <tr>
                <th className="px-4 py-3 text-left">Token</th>
                <th className="px-4 py-3 text-left">Patient</th>
                <th className="px-4 py-3 text-left">Phone</th>
                <th className="px-4 py-3 text-left">Priority</th>
                <th className="px-4 py-3 text-left">Status</th>
                <th className="px-4 py-3 text-left">Counter</th>
                <th className="px-4 py-3 text-left">Time</th>
                <th className="px-4 py-3 text-left">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-gray-400">
                    {queue.length === 0 ? 'No tokens booked yet.' : 'No tokens in this filter.'}
                  </td>
                </tr>
              )}
              {filtered.map(t => {
                const ps      = priorityStyle[t.priority] || priorityStyle.normal;
                const isNextUp = nextUp && t._id === nextUp._id;
                return (
                  <tr
                    key={t._id}
                    className={`${
                      t.status === 'active'
                        ? 'bg-green-50 border-l-4 border-green-500'
                        : ps.row
                    } ${isNextUp ? 'outline outline-2 outline-primary/20' : ''}`}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xl font-extrabold text-primary">{t.tokenNumber}</span>
                        {isNextUp && (
                          <span className="text-xs bg-primary text-white px-1.5 py-0.5 rounded font-medium">NEXT</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-medium">{t.patientName}</td>
                    <td className="px-4 py-3 text-gray-500">{t.phone || '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${ps.badge}`}>
                        {ps.icon} {t.priority}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs capitalize ${statusBadge[t.status]}`}>
                        {t.status === 'active' ? '🔔 Active' : t.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">{t.assignedCounter || '—'}</td>
                    <td className="px-4 py-3 text-gray-400 text-xs">
                      {new Date(t.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-2">
                        {t.status === 'active' && (
                          <button
                            onClick={() => markToken(t.tokenNumber, 'done')}
                            className="px-3 py-1 text-xs bg-green-600 text-white rounded-lg hover:bg-green-700"
                          >✓ Done</button>
                        )}
                        {(t.status === 'waiting' || t.status === 'active') && (
                          <button
                            onClick={() => markToken(t.tokenNumber, 'skipped')}
                            className="px-3 py-1 text-xs bg-red-50 text-red-600 border border-red-200 rounded-lg hover:bg-red-100"
                          >Skip</button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

      </div>

      <CallModal
        open={callModal.open}
        token={callModal.token}
        counter={callModal.counter}
        onConfirm={() => setCallModal({ open: false })}
        onClose={() => setCallModal({ open: false })}
      />
      <Toast
        show={toast.show}
        message={toast.msg}
        type={toast.type}
        onClose={() => setToast({ show: false, msg: '' })}
      />
    </div>
  );
}
