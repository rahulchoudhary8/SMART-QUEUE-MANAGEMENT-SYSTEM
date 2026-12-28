import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { useNavigate } from 'react-router-dom';
import { Chart as ChartJS, ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, Title } from 'chart.js';
import { Doughnut, Bar } from 'react-chartjs-2';
import Toast from '../components/Toast';

ChartJS.register(ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, Title);

import { API_BASE as api } from '../config';
const authH = () => ({ Authorization: `Bearer ${localStorage.getItem('hqs_token')}` });
function getStaff() { try { return JSON.parse(localStorage.getItem('hqs_staff') || 'null'); } catch { return null; } }

const TABS = ['Overview', 'Hospitals', 'Departments', 'Staff', 'Analytics', 'Reset'];

export default function AdminDashboard() {
  const nav = useNavigate();
  const staffInfo = getStaff();

  const [tab, setTab]             = useState('Overview');
  const [hospitals, setHospitals] = useState([]);
  const [selHospital, setSelHospital] = useState('');
  const [depts, setDepts]         = useState([]);
  const [allStaff, setAllStaff]   = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [toast, setToast]         = useState({ show: false, msg: '', type: 'info' });

  const [hForm, setHForm] = useState({ name: '', address: '', phone: '' });
  const [dForm, setDForm] = useState({ name: '', code: '', counters: 'Counter 1, Counter 2' });
  const [sForm, setSForm] = useState({ username: '', password: '', name: '', role: 'reception', deptId: '', counterLabel: '' });
  const [showHForm, setShowHForm] = useState(false);
  const [showDForm, setShowDForm] = useState(false);
  const [showSForm, setShowSForm] = useState(false);

  const showToast = (msg, type = 'info') => setToast({ show: true, msg, type });

  useEffect(() => {
    if (!localStorage.getItem('hqs_token') || staffInfo?.role !== 'admin') {
      nav('/staff/login'); return;
    }
    loadHospitals();
    loadAllStaff();
  }, []);

  useEffect(() => {
    if (selHospital) { loadDepts(); loadAnalytics(); }
  }, [selHospital]);

  // Also reload depts whenever tab changes to Reset
  useEffect(() => {
    if (tab === 'Reset' && selHospital) loadDepts();
  }, [tab]);

  async function loadHospitals() {
    const r = await axios.get(`${api}/api/admin/hospitals`, { headers: authH() }).catch(() => null);
    if (r?.data) {
      setHospitals(r.data);
      if (r.data.length && !selHospital) setSelHospital(r.data[0]._id);
    }
  }
  async function loadDepts() {
    if (!selHospital) return;
    const r = await axios.get(`${api}/api/admin/hospitals/${selHospital}/departments`, { headers: authH() }).catch(() => null);
    if (r?.data) setDepts(r.data);
  }
  async function loadAllStaff() {
    const r = await axios.get(`${api}/api/admin/staff`, { headers: authH() }).catch(() => null);
    if (r?.data) setAllStaff(r.data);
  }
  async function loadAnalytics() {
    const r = await axios.get(`${api}/api/admin/analytics`, { headers: authH(), params: { hId: selHospital } }).catch(() => null);
    if (r?.data) setAnalytics(r.data);
  }

  async function createHospital() {
    if (!hForm.name) return showToast('Hospital name required', 'error');
    await axios.post(`${api}/api/admin/hospitals`, hForm, { headers: authH() });
    showToast('Hospital created!', 'success');
    setHForm({ name: '', address: '', phone: '' }); setShowHForm(false);
    loadHospitals();
  }
  async function createDept() {
    if (!dForm.name || !dForm.code) return showToast('Name and code required', 'error');
    const counters = dForm.counters.split(',').map(c => ({ label: c.trim() })).filter(c => c.label);
    await axios.post(`${api}/api/admin/hospitals/${selHospital}/departments`, { ...dForm, counters }, { headers: authH() });
    showToast('Department created!', 'success');
    setDForm({ name: '', code: '', counters: 'Counter 1, Counter 2' }); setShowDForm(false);
    loadDepts();
  }
  async function toggleDept(dId, isActive) {
    await axios.put(`${api}/api/admin/departments/${dId}`, { isActive: !isActive }, { headers: authH() });
    showToast(isActive ? 'Deactivated.' : 'Activated.', 'info');
    loadDepts();
  }
  async function createStaff() {
    if (!sForm.username || !sForm.password) return showToast('Username and password required', 'error');
    await axios.post(`${api}/api/admin/staff`, { ...sForm, hospitalId: selHospital }, { headers: authH() })
      .catch(e => { showToast(e.response?.data?.error || 'Error', 'error'); throw e; });
    showToast('Staff created!', 'success');
    setSForm({ username: '', password: '', name: '', role: 'reception', deptId: '', counterLabel: '' });
    setShowSForm(false); loadAllStaff();
  }
  async function deleteStaff(id) {
    if (!confirm('Delete this staff member?')) return;
    await axios.delete(`${api}/api/admin/staff/${id}`, { headers: authH() });
    showToast('Deleted.', 'info'); loadAllStaff();
  }
  async function resetDept(dId, dName) {
    if (!window.confirm('Reset queue for "' + dName + '"?\nAll tokens deleted. Counter goes back to 1.')) return;
    try {
      await axios.post(`${api}/api/admin/dept/${dId}/reset`, {}, { headers: authH() });
      showToast(dName + ' queue reset. Token counter back to 1.', 'success');
    } catch { showToast('Reset failed.', 'error'); }
  }
  async function resetAll() {
    if (!window.confirm('Reset ALL department queues in this hospital?\nThis cannot be undone.')) return;
    try {
      const r = await axios.post(`${api}/api/admin/hospital/${selHospital}/reset-all`, {}, { headers: authH() });
      showToast('All queues reset. ' + r.data.deletedTokens + ' tokens deleted.', 'success');
    } catch { showToast('Reset failed.', 'error'); }
  }
  function logout() {
    localStorage.removeItem('hqs_token'); localStorage.removeItem('hqs_staff'); nav('/staff/login');
  }

  const statusData = analytics ? {
    labels: analytics.byStatus.map(s => s._id),
    datasets: [{ data: analytics.byStatus.map(s => s.count), backgroundColor: ['#f59e0b','#22c55e','#3b82f6','#ef4444'] }]
  } : null;
  const priorityData = analytics ? {
    labels: analytics.byPriority.map(s => s._id),
    datasets: [{ data: analytics.byPriority.map(s => s.count), backgroundColor: ['#006d6d','#f59e0b','#ef4444'] }]
  } : null;
  const hourData = analytics ? {
    labels: analytics.byHour.map(h => h._id + ':00'),
    datasets: [{ label: 'Tokens', data: analytics.byHour.map(h => h.count), backgroundColor: '#006d6d88', borderColor: '#006d6d', borderWidth: 1 }]
  } : null;

  return (
    <div className="min-h-screen bg-gray-50">

      <nav className="bg-primary text-white px-6 py-3 flex items-center justify-between shadow">
        <div className="flex items-center gap-3">
          <span className="text-xl font-bold">HQS</span>
          <span className="text-sm opacity-80">Admin Panel</span>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span className="opacity-80">Admin: {staffInfo?.name}</span>
          <a href="/staff/dashboard" className="bg-white/20 px-3 py-1 rounded hover:bg-white/30">Staff View</a>
          <button onClick={logout} className="bg-white/20 px-3 py-1 rounded hover:bg-white/30">Logout</button>
        </div>
      </nav>

      <div className="max-w-7xl mx-auto px-6 py-6">

        {/* Hospital + Tabs row */}
        <div className="flex flex-col gap-3 mb-6">
          <div className="flex items-center gap-2">
            <label className="text-sm text-gray-600 font-medium">Hospital:</label>
            <select
              className="border rounded-lg px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-primary"
              value={selHospital}
              onChange={e => setSelHospital(e.target.value)}
            >
              {hospitals.map(h => (
                <option key={h._id} value={h._id}>{h.name}</option>
              ))}
            </select>
          </div>
          <div className="flex gap-2 flex-wrap">
            {TABS.map(t => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={
                  t === 'Reset'
                    ? (tab === 'Reset'
                        ? 'px-4 py-2 rounded-lg text-sm font-semibold bg-red-600 text-white border border-red-600'
                        : 'px-4 py-2 rounded-lg text-sm font-semibold bg-white text-red-600 border-2 border-red-400 hover:bg-red-50')
                    : (tab === t
                        ? 'px-4 py-2 rounded-lg text-sm font-medium bg-primary text-white border border-primary'
                        : 'px-4 py-2 rounded-lg text-sm font-medium bg-white text-gray-600 border border-gray-300 hover:border-primary')
                }
              >
                {t === 'Reset' ? '🔄 Reset' : t}
              </button>
            ))}
          </div>
        </div>

        {/* OVERVIEW */}
        {tab === 'Overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-white rounded-xl shadow p-5">
                <div className="text-sm text-gray-500 mb-1">Total Hospitals</div>
                <div className="text-4xl font-bold text-primary">{hospitals.length}</div>
              </div>
              <div className="bg-white rounded-xl shadow p-5">
                <div className="text-sm text-gray-500 mb-1">Departments</div>
                <div className="text-4xl font-bold text-primary">{depts.length}</div>
              </div>
              <div className="bg-white rounded-xl shadow p-5">
                <div className="text-sm text-gray-500 mb-1">Total Staff</div>
                <div className="text-4xl font-bold text-primary">{allStaff.length}</div>
              </div>
            </div>
            {analytics && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white rounded-xl shadow p-5">
                  <h3 className="text-sm font-semibold text-gray-700 mb-3">Total Tokens: {analytics.totals}</h3>
                  {statusData && <Doughnut data={statusData} options={{ plugins: { legend: { position: 'bottom' } } }} />}
                </div>
                <div className="bg-white rounded-xl shadow p-5">
                  <h3 className="text-sm font-semibold text-gray-700 mb-3">By Priority</h3>
                  {priorityData && <Doughnut data={priorityData} options={{ plugins: { legend: { position: 'bottom' } } }} />}
                </div>
              </div>
            )}
          </div>
        )}

        {/* HOSPITALS */}
        {tab === 'Hospitals' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button onClick={() => setShowHForm(!showHForm)} className="bg-primary text-white px-4 py-2 rounded-lg text-sm">+ Add Hospital</button>
            </div>
            {showHForm && (
              <div className="bg-white rounded-xl shadow p-5 grid grid-cols-1 md:grid-cols-3 gap-3">
                <input className="border rounded-lg p-2 text-sm" placeholder="Hospital name *" value={hForm.name} onChange={e => setHForm(f => ({ ...f, name: e.target.value }))} />
                <input className="border rounded-lg p-2 text-sm" placeholder="Address" value={hForm.address} onChange={e => setHForm(f => ({ ...f, address: e.target.value }))} />
                <input className="border rounded-lg p-2 text-sm" placeholder="Phone" value={hForm.phone} onChange={e => setHForm(f => ({ ...f, phone: e.target.value }))} />
                <button onClick={createHospital} className="bg-primary text-white rounded-lg py-2 text-sm">Create</button>
              </div>
            )}
            <div className="bg-white rounded-xl shadow overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                  <tr>
                    <th className="px-4 py-3 text-left">Name</th>
                    <th className="px-4 py-3 text-left">Address</th>
                    <th className="px-4 py-3 text-left">Phone</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {hospitals.map(h => (
                    <tr key={h._id}>
                      <td className="px-4 py-3 font-medium">{h.name}</td>
                      <td className="px-4 py-3 text-gray-500">{h.address || '-'}</td>
                      <td className="px-4 py-3 text-gray-500">{h.phone || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* DEPARTMENTS */}
        {tab === 'Departments' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button onClick={() => setShowDForm(!showDForm)} className="bg-primary text-white px-4 py-2 rounded-lg text-sm">+ Add Department</button>
            </div>
            {showDForm && (
              <div className="bg-white rounded-xl shadow p-5 grid grid-cols-1 md:grid-cols-3 gap-3">
                <input className="border rounded-lg p-2 text-sm" placeholder="Dept name * e.g. OPD" value={dForm.name} onChange={e => setDForm(f => ({ ...f, name: e.target.value }))} />
                <input className="border rounded-lg p-2 text-sm" placeholder="Code * e.g. opd" value={dForm.code} onChange={e => setDForm(f => ({ ...f, code: e.target.value }))} />
                <input className="border rounded-lg p-2 text-sm" placeholder="Counters comma-separated" value={dForm.counters} onChange={e => setDForm(f => ({ ...f, counters: e.target.value }))} />
                <button onClick={createDept} className="bg-primary text-white rounded-lg py-2 text-sm">Create</button>
              </div>
            )}
            <div className="bg-white rounded-xl shadow overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                  <tr>
                    <th className="px-4 py-3 text-left">Name</th>
                    <th className="px-4 py-3 text-left">Code</th>
                    <th className="px-4 py-3 text-left">Counters</th>
                    <th className="px-4 py-3 text-left">Avg Service</th>
                    <th className="px-4 py-3 text-left">Status</th>
                    <th className="px-4 py-3 text-left">Display</th>
                    <th className="px-4 py-3 text-left">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {depts.map(d => (
                    <tr key={d._id}>
                      <td className="px-4 py-3 font-medium">{d.name}</td>
                      <td className="px-4 py-3 font-mono text-xs text-gray-500">{d.code}</td>
                      <td className="px-4 py-3 text-gray-500">{d.counters?.map(c => c.label).join(', ') || '-'}</td>
                      <td className="px-4 py-3 text-gray-500">{Math.ceil((d.avgServiceSeconds || 300) / 60)} min</td>
                      <td className="px-4 py-3">
                        <span className={'px-2 py-0.5 rounded-full text-xs ' + (d.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500')}>
                          {d.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <a href={'/display/' + d._id} target="_blank" className="text-primary text-xs underline">Open</a>
                      </td>
                      <td className="px-4 py-3">
                        <button onClick={() => toggleDept(d._id, d.isActive)}
                          className={'px-2 py-1 rounded text-xs ' + (d.isActive ? 'bg-red-50 text-red-600' : 'bg-green-50 text-green-700')}>
                          {d.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* STAFF */}
        {tab === 'Staff' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button onClick={() => setShowSForm(!showSForm)} className="bg-primary text-white px-4 py-2 rounded-lg text-sm">+ Add Staff</button>
            </div>
            {showSForm && (
              <div className="bg-white rounded-xl shadow p-5 grid grid-cols-2 md:grid-cols-3 gap-3">
                <input className="border rounded-lg p-2 text-sm" placeholder="Username *" value={sForm.username} onChange={e => setSForm(f => ({ ...f, username: e.target.value }))} />
                <input type="password" className="border rounded-lg p-2 text-sm" placeholder="Password *" value={sForm.password} onChange={e => setSForm(f => ({ ...f, password: e.target.value }))} />
                <input className="border rounded-lg p-2 text-sm" placeholder="Full name" value={sForm.name} onChange={e => setSForm(f => ({ ...f, name: e.target.value }))} />
                <select className="border rounded-lg p-2 text-sm" value={sForm.role} onChange={e => setSForm(f => ({ ...f, role: e.target.value }))}>
                  <option value="admin">Admin</option>
                  <option value="reception">Reception</option>
                  <option value="doctor">Doctor</option>
                </select>
                <select className="border rounded-lg p-2 text-sm" value={sForm.deptId} onChange={e => setSForm(f => ({ ...f, deptId: e.target.value }))}>
                  <option value="">No dept</option>
                  {depts.map(d => <option key={d._id} value={d._id}>{d.name}</option>)}
                </select>
                <input className="border rounded-lg p-2 text-sm" placeholder="Counter e.g. Counter 1" value={sForm.counterLabel} onChange={e => setSForm(f => ({ ...f, counterLabel: e.target.value }))} />
                <button onClick={createStaff} className="col-span-2 md:col-span-1 bg-primary text-white rounded-lg py-2 text-sm">Create Staff</button>
              </div>
            )}
            <div className="bg-white rounded-xl shadow overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                  <tr>
                    <th className="px-4 py-3 text-left">Name</th>
                    <th className="px-4 py-3 text-left">Username</th>
                    <th className="px-4 py-3 text-left">Role</th>
                    <th className="px-4 py-3 text-left">Department</th>
                    <th className="px-4 py-3 text-left">Counter</th>
                    <th className="px-4 py-3 text-left">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {allStaff.map(s => (
                    <tr key={s._id}>
                      <td className="px-4 py-3 font-medium">{s.name || '-'}</td>
                      <td className="px-4 py-3 font-mono text-xs text-gray-600">{s.username}</td>
                      <td className="px-4 py-3">
                        <span className={'px-2 py-0.5 rounded-full text-xs capitalize ' +
                          (s.role === 'admin' ? 'bg-purple-100 text-purple-700' :
                           s.role === 'doctor' ? 'bg-blue-100 text-blue-700' :
                           'bg-gray-100 text-gray-600')}>
                          {s.role}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-500">{s.deptId?.name || '-'}</td>
                      <td className="px-4 py-3 text-gray-500">{s.counterLabel || '-'}</td>
                      <td className="px-4 py-3">
                        <button onClick={() => deleteStaff(s._id)} className="px-2 py-1 rounded text-xs bg-red-50 text-red-600">Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ANALYTICS */}
        {tab === 'Analytics' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-white rounded-xl shadow p-5 text-center">
                <div className="text-4xl font-bold text-primary">{analytics?.totals ?? '-'}</div>
                <div className="text-sm text-gray-500 mt-1">Total Tokens</div>
              </div>
              {analytics?.byStatus.map(s => (
                <div key={s._id} className="bg-white rounded-xl shadow p-5 text-center">
                  <div className="text-4xl font-bold text-primary">{s.count}</div>
                  <div className="text-sm text-gray-500 mt-1 capitalize">{s._id}</div>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {statusData && (
                <div className="bg-white rounded-xl shadow p-5">
                  <h3 className="text-sm font-semibold text-gray-700 mb-3">Status Distribution</h3>
                  <Doughnut data={statusData} options={{ plugins: { legend: { position: 'bottom' } } }} />
                </div>
              )}
              {priorityData && (
                <div className="bg-white rounded-xl shadow p-5">
                  <h3 className="text-sm font-semibold text-gray-700 mb-3">By Priority</h3>
                  <Doughnut data={priorityData} options={{ plugins: { legend: { position: 'bottom' } } }} />
                </div>
              )}
            </div>
            {hourData && hourData.labels.length > 0 && (
              <div className="bg-white rounded-xl shadow p-5">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Tokens by Hour</h3>
                <Bar data={hourData} options={{ responsive: true, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }} />
              </div>
            )}
            <button onClick={loadAnalytics} className="text-sm text-primary underline">Refresh analytics</button>
          </div>
        )}

        {/* RESET */}
        {tab === 'Reset' && (
          <div className="space-y-5 max-w-2xl">

            <div className="bg-yellow-50 border border-yellow-300 rounded-xl p-4 text-sm text-yellow-800">
              <strong>Warning:</strong> Resetting deletes all tokens for that department and resets the counter back to 1. This cannot be undone.
            </div>

            <div className="bg-white rounded-xl shadow p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-semibold text-gray-800">Reset by Department</h3>
                  <p className="text-sm text-gray-500">Clear one queue and restart token counter from 1.</p>
                </div>
                <button onClick={loadDepts} className="text-xs text-primary border border-primary px-3 py-1 rounded-lg hover:bg-primary hover:text-white">
                  Reload list
                </button>
              </div>

              {depts.length === 0 ? (
                <div className="text-center py-8 border-2 border-dashed border-gray-200 rounded-lg">
                  <p className="text-gray-400 text-sm mb-3">No departments loaded yet.</p>
                  <button onClick={loadDepts} className="bg-primary text-white px-4 py-2 rounded-lg text-sm">
                    Load Departments
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {depts.map(d => (
                    <div key={d._id} className="flex items-center justify-between border border-gray-200 rounded-lg px-4 py-3 hover:bg-gray-50">
                      <div>
                        <div className="font-medium text-gray-800">{d.name}</div>
                        <div className="text-xs text-gray-400 font-mono">code: {d.code}</div>
                      </div>
                      <button
                        onClick={() => resetDept(d._id, d.name)}
                        className="px-4 py-1.5 text-sm bg-red-50 text-red-600 border border-red-300 rounded-lg hover:bg-red-600 hover:text-white transition-colors font-medium"
                      >
                        Reset Queue
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-xl shadow p-5 border-2 border-red-100">
              <h3 className="font-semibold text-red-700 mb-1">Reset All Departments</h3>
              <p className="text-sm text-gray-500 mb-4">
                Clears every department queue in this hospital. All counters go back to 1.
              </p>
              <button
                onClick={resetAll}
                className="px-6 py-2.5 bg-red-600 text-white rounded-lg font-semibold hover:bg-red-700 text-sm"
              >
                Reset All Queues Now
              </button>
            </div>

            <div className="bg-gray-50 border rounded-xl p-4 text-sm text-gray-500">
              Tip: Run a full reset every morning before the hospital opens. You can also automate this with the daily-reset.js script using a cron job.
            </div>

          </div>
        )}

      </div>

      <Toast show={toast.show} message={toast.msg} type={toast.type} onClose={() => setToast({ show: false, msg: '' })} />
    </div>
  );
}
