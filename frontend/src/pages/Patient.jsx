import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { QRCodeSVG } from 'qrcode.react';
import Toast from '../components/Toast';
import ChatBot from '../components/ChatBot';

import { API_BASE as api } from '../config';

export default function Patient() {
  const [hospitals, setHospitals]   = useState([]);
  const [depts, setDepts]           = useState([]);
  const [hospitalId, setHospitalId] = useState('');
  const [deptId, setDeptId]         = useState('');
  const [name, setName]             = useState('');
  const [phone, setPhone]           = useState('');
  const [priority, setPriority]     = useState('normal');
  const [result, setResult]         = useState(null);  // { tokenNumber, etaMinutes, deptId }
  const [loading, setLoading]       = useState(false);
  const [toast, setToast]           = useState({ show: false, msg: '', type: 'info' });

  useEffect(() => {
    axios.get(`${api}/api/public/hospitals`).then(r => setHospitals(r.data)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!hospitalId) { setDepts([]); setDeptId(''); return; }
    axios.get(`${api}/api/public/hospitals/${hospitalId}/departments`)
      .then(r => { setDepts(r.data); setDeptId(r.data[0]?._id || ''); })
      .catch(() => {});
  }, [hospitalId]);

  const showToast = (msg, type = 'info') => setToast({ show: true, msg, type });

  async function book() {
    if (!hospitalId || !deptId) return showToast('Please select hospital and department', 'error');
    if (!name.trim()) return showToast('Please enter patient name', 'error');
    if (!phone.trim()) return showToast('Please enter phone number', 'error');
    if (!/^\d{10}$/.test(phone.trim())) return showToast('Phone number must be exactly 10 digits', 'error');
    setLoading(true);
    try {
      const res = await axios.post(`${api}/api/hospital/${hospitalId}/dept/${deptId}/token`, {
        patientName: name, phone, priority, source: 'app'
      });
      setResult({ tokenNumber: res.data.tokenNumber, etaMinutes: res.data.etaMinutes, deptId });
      showToast(`Token ${res.data.tokenNumber} booked! SMS sent if configured.`, 'success');
      setName(''); setPhone(''); setPriority('normal');
    } catch {
      showToast('Booking failed. Please try again.', 'error');
    } finally {
      setLoading(false);
    }
  }

  function reset() {
    setName(''); setPhone(''); setPriority('normal'); setResult(null);
  }

  const selectedDept = depts.find(d => d._id === deptId);

  return (
    <div className="min-h-screen bg-gradient-to-br from-teal-50 to-white py-10">
      <div className="max-w-5xl mx-auto px-6">

        {/* Header */}
        <header className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-bold text-primary">🏥 HQS — Book Your Token</h1>
            <p className="text-sm text-gray-500 mt-1">Contactless queue booking for all departments</p>
          </div>
          <div className="flex gap-3 text-sm">
            <a href="/token-status" className="text-primary underline">Check Token Status</a>
            <a href="/staff/login" className="text-gray-500 underline">Staff Login</a>
          </div>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

          {/* Booking Form */}
          <section className="lg:col-span-2 bg-white rounded-xl shadow p-6 space-y-4">
            <h2 className="text-lg font-semibold text-gray-800">Patient Details</h2>

            {/* Hospital select */}
            <div>
              <label className="block text-sm text-gray-600 mb-1">Hospital</label>
              <select
                className="w-full border rounded-lg p-3 text-gray-800 focus:ring-2 focus:ring-primary outline-none"
                value={hospitalId} onChange={e => setHospitalId(e.target.value)}
              >
                <option value="">— Select hospital —</option>
                {hospitals.map(h => <option key={h._id} value={h._id}>{h.name}</option>)}
              </select>
            </div>

            {/* Department select */}
            <div>
              <label className="block text-sm text-gray-600 mb-1">Department</label>
              <select
                className="w-full border rounded-lg p-3 text-gray-800 focus:ring-2 focus:ring-primary outline-none"
                value={deptId} onChange={e => setDeptId(e.target.value)}
                disabled={!depts.length}
              >
                <option value="">— Select department —</option>
                {depts.map(d => (
                  <option key={d._id} value={d._id}>
                    {d.name} {d.avgServiceSeconds ? `(~${Math.ceil(d.avgServiceSeconds / 60)} min/token)` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Name + Phone */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm text-gray-600 mb-1">Patient Name</label>
                <input
                  className="w-full border rounded-lg p-3 focus:ring-2 focus:ring-primary outline-none"
                  placeholder="Full name"
                  value={name} onChange={e => setName(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">Phone Number</label>
                <input
                  className={`w-full border rounded-lg p-3 focus:ring-2 outline-none ${
                    phone && !/^\d{10}$/.test(phone)
                      ? 'border-red-400 focus:ring-red-300 bg-red-50'
                      : 'focus:ring-primary'
                  }`}
                  placeholder="10-digit mobile number"
                  maxLength={10}
                  value={phone}
                  onChange={e => setPhone(e.target.value.replace(/\D/g, ''))}
                />
                {phone && !/^\d{10}$/.test(phone) && (
                  <p className="text-xs text-red-500 mt-1">
                    ⚠ Enter exactly 10 digits ({phone.length}/10)
                  </p>
                )}
                {phone && /^\d{10}$/.test(phone) && (
                  <p className="text-xs text-green-600 mt-1">✓ Valid number</p>
                )}
              </div>
            </div>

            {/* Priority */}
            <div>
              <label className="block text-sm text-gray-600 mb-1">Priority</label>
              <div className="flex gap-3">
                {['normal', 'elderly', 'emergency'].map(p => (
                  <button
                    key={p}
                    onClick={() => setPriority(p)}
                    className={`px-4 py-2 rounded-full border text-sm capitalize transition-all ${
                      priority === p
                        ? p === 'emergency' ? 'bg-red-600 text-white border-red-600'
                          : p === 'elderly' ? 'bg-amber-500 text-white border-amber-500'
                          : 'bg-primary text-white border-primary'
                        : 'text-gray-600 hover:border-primary'
                    }`}
                  >{p}</button>
                ))}
              </div>
            </div>

            {/* Actions */}
            <div className="flex gap-3 pt-2">
              <button
                onClick={book} disabled={loading}
                className="bg-primary text-white px-6 py-3 rounded-lg shadow hover:shadow-md disabled:opacity-60 font-medium"
              >{loading ? 'Booking…' : 'Get Token'}</button>
              <button onClick={reset} className="px-5 py-3 rounded-lg border text-gray-600 hover:bg-gray-50">
                Reset
              </button>
            </div>

            <p className="text-xs text-gray-400">
              📱 An SMS confirmation will be sent to your phone number if SMS is configured.
            </p>
          </section>

          {/* Token Result */}
          <aside className="space-y-4">
            {result ? (
              <div className="bg-white rounded-xl shadow p-5 text-center space-y-3">
                <div className="text-sm text-gray-500 font-medium uppercase tracking-wide">Your Token</div>
                <div className="text-6xl font-extrabold text-primary">{result.tokenNumber}</div>
                <div className="text-sm text-gray-600">
                  Dept: <span className="font-medium">{selectedDept?.name || '—'}</span>
                </div>
                {result.etaMinutes > 0 && (
                  <div className="bg-teal-50 rounded-lg px-4 py-2 text-sm text-teal-700 font-medium">
                    ⏱ Est. wait: ~{result.etaMinutes} min
                  </div>
                )}
                <div className="flex justify-center pt-2">
                  <QRCodeSVG
                    value={`${window.location.origin}/token-status?tokenNumber=${result.tokenNumber}&deptId=${result.deptId}`}
                    size={120}
                  />
                </div>
                <p className="text-xs text-gray-400">Scan QR to check live status</p>
                <a
                  href={`/token-status?tokenNumber=${result.tokenNumber}&deptId=${result.deptId}`}
                  className="block text-sm text-primary underline"
                >Check live status →</a>
              </div>
            ) : (
              <div className="bg-white rounded-xl shadow p-5 text-center text-gray-400 text-sm">
                Your token will appear here after booking.
              </div>
            )}

            {/* Quick links */}
            <div className="bg-white rounded-xl shadow p-4 space-y-2">
              <div className="text-sm text-gray-500 font-medium">Quick Links</div>
              <a href="/token-status" className="block text-primary underline text-sm">🔍 Check Token Status</a>
              <a href="/display" className="block text-primary underline text-sm">📺 Open Display Board</a>
              <a href="/staff/login" className="block text-gray-500 underline text-sm">👤 Staff Login</a>
            </div>
          </aside>
        </div>
      </div>

      <Toast show={toast.show} message={toast.msg} type={toast.type} onClose={() => setToast({ show: false, msg: '' })} />
      <ChatBot />
    </div>
  );
}
