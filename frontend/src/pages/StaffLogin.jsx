import React, { useState } from 'react';
import axios from 'axios';
import { useNavigate } from 'react-router-dom';

import { API_BASE as api } from '../config';

export default function StaffLogin() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError]       = useState('');
  const [loading, setLoading]   = useState(false);
  const nav = useNavigate();

  async function submit(e) {
    e.preventDefault();
    setLoading(true); setError('');
    try {
      const res = await axios.post(`${api}/api/staff/login`, { username, password });
      localStorage.setItem('hqs_token', res.data.token);
      localStorage.setItem('hqs_staff', JSON.stringify(res.data.staff));
      // Redirect based on role
      if (res.data.staff.role === 'admin') {
        nav('/admin');
      } else {
        nav('/staff/dashboard');
      }
    } catch {
      setError('Invalid username or password. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-teal-50 to-white px-4">
      <div className="max-w-md w-full">

        <div className="text-center mb-6">
          <div className="text-4xl mb-2">🏥</div>
          <h1 className="text-2xl font-bold text-primary">HQS Staff Portal</h1>
          <p className="text-sm text-gray-500 mt-1">Hospital Queue System — Staff Login</p>
        </div>

        <div className="bg-white rounded-xl shadow p-6">
          {error && (
            <div className="bg-red-50 text-red-700 text-sm px-4 py-2 rounded-lg mb-4">{error}</div>
          )}

          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="block text-sm text-gray-600 mb-1">Username</label>
              <input
                className="w-full border rounded-lg p-3 focus:ring-2 focus:ring-primary outline-none"
                placeholder="Enter your username"
                value={username}
                onChange={e => setUsername(e.target.value)}
                autoComplete="username"
              />
            </div>
            <div>
              <label className="block text-sm text-gray-600 mb-1">Password</label>
              <input
                type="password"
                className="w-full border rounded-lg p-3 focus:ring-2 focus:ring-primary outline-none"
                placeholder="Enter your password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-primary text-white py-3 rounded-lg font-medium shadow hover:shadow-md disabled:opacity-60"
            >{loading ? 'Signing in…' : 'Sign In'}</button>
          </form>

          
        </div>

        <div className="mt-4 text-center">
          <a href="/patient" className="text-sm text-gray-500 underline">← Patient booking page</a>
        </div>
      </div>
    </div>
  );
}
