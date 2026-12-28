import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { useSearchParams } from 'react-router-dom';

const api = import.meta.env.VITE_API_BASE || 'http://localhost:5000';

const statusColors = {
  waiting: 'bg-amber-100 text-amber-700',
  active:  'bg-green-100 text-green-700',
  done:    'bg-blue-100 text-blue-700',
  skipped: 'bg-red-100 text-red-700',
};

const statusLabel = {
  waiting: '⏳ Waiting',
  active:  '📢 Now Being Called!',
  done:    '✅ Served',
  skipped: '⏭ Skipped',
};

export default function TokenStatus() {
  const [params]                      = useSearchParams();
  const [hospitals, setHospitals]     = useState([]);
  const [depts, setDepts]             = useState([]);
  const [hospitalId, setHospitalId]   = useState('');
  const [tokenNumber, setTokenNumber] = useState(params.get('tokenNumber') || '');
  const [deptId, setDeptId]           = useState(params.get('deptId') || '');
  const [result, setResult]           = useState(null);
  const [loading, setLoading]         = useState(false);
  const [loadingDepts, setLoadingDepts] = useState(false);
  const [error, setError]             = useState('');
  const [lastFetched, setLastFetched] = useState(null);
  const lastQueryRef                  = useRef({ tokenNumber: '', deptId: '' });

  // Load hospitals & departments on mount, matching ?deptId= if present
  useEffect(() => {
    const initialTokenNumber = params.get('tokenNumber') || '';
    const initialDeptId      = params.get('deptId') || '';

    async function loadInitial() {
      setLoadingDepts(true);
      try {
        const hRes = await axios.get(`${api}/api/public/hospitals`);
        const list = hRes.data || [];
        setHospitals(list);

        if (list.length > 0) {
          let matchedHospitalId = list[0]._id;
          let matchedDepts = [];

          if (initialDeptId) {
            const deptResults = await Promise.all(
              list.map(h =>
                axios.get(`${api}/api/public/hospitals/${h._id}/departments`)
                  .then(r => ({ hospitalId: h._id, depts: r.data || [] }))
                  .catch(() => ({ hospitalId: h._id, depts: [] }))
              )
            );
            const match = deptResults.find(dr => dr.depts.some(d => d._id === initialDeptId));
            if (match) {
              matchedHospitalId = match.hospitalId;
              matchedDepts = match.depts;
            } else {
              matchedDepts = deptResults[0]?.depts || [];
            }
          } else {
            const dRes = await axios.get(`${api}/api/public/hospitals/${matchedHospitalId}/departments`);
            matchedDepts = dRes.data || [];
          }

          setHospitalId(matchedHospitalId);
          setDepts(matchedDepts);
        }
      } catch {
        setError('Could not load departments. Please try again.');
      } finally {
        setLoadingDepts(false);
      }
    }

    loadInitial();

    if (initialTokenNumber && initialDeptId) {
      fetchStatus(initialTokenNumber, initialDeptId);
    }
  }, []);

  async function handleHospitalChange(newHospitalId) {
    setHospitalId(newHospitalId);
    setDeptId('');
    setDepts([]);
    setResult(null);
    setError('');
    if (!newHospitalId) return;

    setLoadingDepts(true);
    try {
      const r = await axios.get(`${api}/api/public/hospitals/${newHospitalId}/departments`);
      setDepts(r.data || []);
    } catch {
      setError('Could not load departments. Please try again.');
    } finally {
      setLoadingDepts(false);
    }
  }

  // Auto-refresh every 30s if token is waiting or active
  useEffect(() => {
    if (!result || (result.status !== 'waiting' && result.status !== 'active')) return;
    const id = setInterval(() => {
      const { tokenNumber: tn, deptId: di } = lastQueryRef.current;
      if (tn && di) fetchStatus(tn, di);
    }, 30000);
    return () => clearInterval(id);
  }, [result]);

  async function fetchStatus(tn, di) {
    if (!tn || !di) { setError('Please enter token number and select a department.'); return; }
    setLoading(true); setError('');
    try {
      const res = await axios.get(`${api}/api/token/status`, { params: { tokenNumber: tn, deptId: di } });
      lastQueryRef.current = { tokenNumber: tn, deptId: di };
      setResult(res.data);
      setLastFetched(new Date());
    } catch {
      setError('Token not found. Please check your token number and department.');
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    fetchStatus(tokenNumber, deptId);
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-teal-50 to-white py-10 px-4">
      <div className="max-w-md mx-auto">

        <div className="mb-6">
          <a href="/patient" className="text-primary text-sm underline">← Back to Booking</a>
        </div>

        <div className="bg-white rounded-xl shadow p-6">
          <h1 className="text-2xl font-bold text-primary mb-1">🔍 Check Token Status</h1>
          <p className="text-sm text-gray-500 mb-5">Enter your token details to see your live position in queue.</p>

          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className="text-sm text-gray-600 block mb-1">Token Number</label>
              <input
                className="w-full border rounded-lg p-3 text-center text-xl font-bold tracking-widest focus:ring-2 focus:ring-primary outline-none"
                placeholder="e.g. 42"
                value={tokenNumber}
                onChange={e => setTokenNumber(e.target.value)}
                type="number"
              />
            </div>

            {hospitals.length > 1 && (
              <div>
                <label className="text-sm text-gray-600 block mb-1">Hospital</label>
                <select
                  className="w-full border rounded-lg p-3 text-gray-800 focus:ring-2 focus:ring-primary outline-none"
                  value={hospitalId}
                  onChange={e => handleHospitalChange(e.target.value)}
                >
                  <option value="">— Select hospital —</option>
                  {hospitals.map(h => <option key={h._id} value={h._id}>{h.name}</option>)}
                </select>
              </div>
            )}

            <div>
              <label className="text-sm text-gray-600 block mb-1">Department</label>
              <select
                className="w-full border rounded-lg p-3 text-gray-800 focus:ring-2 focus:ring-primary outline-none disabled:bg-gray-50 disabled:text-gray-400"
                value={deptId}
                onChange={e => setDeptId(e.target.value)}
                disabled={loadingDepts || !depts.length}
              >
                <option value="">
                  {loadingDepts ? 'Loading departments…' : depts.length ? '— Select department —' : 'No departments available'}
                </option>
                {depts.map(d => (
                  <option key={d._id} value={d._id}>{d.name}</option>
                ))}
              </select>
              <p className="text-xs text-gray-400 mt-1">This is auto-selected when you scan the QR code on your token slip.</p>
            </div>

            {error && <p className="text-red-600 text-sm">{error}</p>}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-primary text-white py-3 rounded-lg font-medium disabled:opacity-60"
            >{loading ? 'Checking…' : 'Check Status'}</button>
          </form>

          {result && (
            <div className="mt-6 space-y-4">
              <div className="border-t pt-4">
                <div className="flex justify-between items-start mb-3">
                  <div>
                    <div className="text-xs text-gray-400 uppercase">Token</div>
                    <div className="text-5xl font-extrabold text-primary">{result.tokenNumber}</div>
                  </div>
                  <span className={`px-3 py-1 rounded-full text-sm font-semibold ${statusColors[result.status]}`}>
                    {statusLabel[result.status]}
                  </span>
                </div>

                <div className="text-sm text-gray-600 mb-1">
                  Patient: <span className="font-medium">{result.patientName}</span>
                </div>
                <div className="text-sm text-gray-600 mb-1">
                  Department: <span className="font-medium">{result.deptName}</span>
                </div>
                {result.priority !== 'normal' && (
                  <div className="text-sm text-gray-600 mb-1">
                    Priority: <span className={`font-medium capitalize ${result.priority === 'emergency' ? 'text-red-600' : 'text-amber-600'}`}>
                      {result.priority}
                    </span>
                  </div>
                )}
              </div>

              {result.status === 'waiting' && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-teal-50 rounded-lg p-3 text-center">
                    <div className="text-2xl font-bold text-primary">{result.positionAhead}</div>
                    <div className="text-xs text-gray-500 mt-1">People ahead</div>
                  </div>
                  <div className="bg-amber-50 rounded-lg p-3 text-center">
                    <div className="text-2xl font-bold text-amber-600">~{result.etaMinutes}</div>
                    <div className="text-xs text-gray-500 mt-1">Min. wait</div>
                  </div>
                </div>
              )}

              {result.status === 'active' && (
                <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-center">
                  <div className="text-green-700 font-bold text-lg">🔔 Your turn now!</div>
                  {result.assignedCounter && (
                    <div className="text-green-600 text-sm mt-1">Proceed to <strong>{result.assignedCounter}</strong></div>
                  )}
                </div>
              )}

              {lastFetched && result.status !== 'done' && result.status !== 'skipped' && (
                <div className="text-xs text-gray-400 text-right">
                  Last updated: {lastFetched.toLocaleTimeString()} · auto-refreshes every 30s
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
