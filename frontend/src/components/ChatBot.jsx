import React, { useState, useRef, useEffect } from 'react';
import axios from 'axios';

import { API_BASE as api } from '../config';

// Conversation steps
const STEPS = {
  GREETING: 'greeting',
  HOSPITAL: 'hospital',
  DEPARTMENT: 'department',
  NAME: 'name',
  PHONE: 'phone',
  PRIORITY: 'priority',
  CONFIRM: 'confirm',
  DONE: 'done',
};

export default function ChatBot() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([
    { from: 'bot', text: "👋 Hi! I'm HQS Assistant. I can book a hospital token for you right here in chat. Shall we start?" }
  ]);
  const [input, setInput] = useState('');
  const [step, setStep] = useState(STEPS.GREETING);
  const [hospitals, setHospitals] = useState([]);
  const [depts, setDepts] = useState([]);
  const [data, setData] = useState({ hospitalId: '', hospitalName: '', deptId: '', deptName: '', name: '', phone: '', priority: 'normal' });
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, open]);

  function addBot(text) {
    setMessages(m => [...m, { from: 'bot', text }]);
  }
  function addUser(text) {
    setMessages(m => [...m, { from: 'user', text }]);
  }

  // Start conversation - fetch hospitals
  function startBooking() {
    addUser('Yes, let\'s book a token');
    setLoading(true);
    axios.get(`${api}/api/public/hospitals`).then(r => {
      setHospitals(r.data);
      setLoading(false);
      if (r.data.length === 1) {
        // auto-pick if only one hospital
        chooseHospital(r.data[0]);
      } else {
        addBot('Great! Which hospital would you like to visit? Please choose one:');
        setStep(STEPS.HOSPITAL);
      }
    }).catch(() => {
      setLoading(false);
      addBot("Sorry, I couldn't load hospitals right now. Please try the form on this page instead.");
    });
  }

  function chooseHospital(h) {
    addUser(h.name);
    setData(d => ({ ...d, hospitalId: h._id, hospitalName: h.name }));
    setLoading(true);
    axios.get(`${api}/api/public/hospitals/${h._id}/departments`).then(r => {
      setDepts(r.data);
      setLoading(false);
      if (!r.data.length) {
        addBot("This hospital has no departments configured yet. Please try the form directly.");
        return;
      }
      addBot(`Got it — ${h.name}. Which department do you need?`);
      setStep(STEPS.DEPARTMENT);
    }).catch(() => {
      setLoading(false);
      addBot("Couldn't load departments. Please try the form on this page.");
    });
  }

  function chooseDept(dept) {
    addUser(dept.name);
    setData(d => ({ ...d, deptId: dept._id, deptName: dept.name }));
    addBot(`${dept.name} it is. What's the patient's full name?`);
    setStep(STEPS.NAME);
  }

  function submitName() {
    const val = input.trim();
    if (!val) return;
    addUser(val);
    setData(d => ({ ...d, name: val }));
    setInput('');
    addBot("Thanks! Now, what's the 10-digit mobile number? (used for SMS updates)");
    setStep(STEPS.PHONE);
  }

  function submitPhone() {
    const val = input.trim();
    if (!val) return;
    const digits = val.replace(/\D/g, '');
    if (!/^\d{10}$/.test(digits)) {
      addUser(val);
      addBot('⚠ That doesn\'t look like a valid 10-digit number. Please enter exactly 10 digits.');
      setInput('');
      return;
    }
    addUser(digits);
    setData(d => ({ ...d, phone: digits }));
    setInput('');
    addBot('Is this an Emergency, an Elderly patient, or a Normal visit?');
    setStep(STEPS.PRIORITY);
  }

  function choosePriority(p) {
    const labels = { normal: 'Normal', elderly: 'Elderly', emergency: 'Emergency' };
    addUser(labels[p]);
    setData(d => ({ ...d, priority: p }));
    setStep(STEPS.CONFIRM);
  }

  function confirmBooking(yes) {
    if (!yes) {
      addUser('No, cancel');
      addBot('No problem! Let me know if you\'d like to start over.');
      setStep(STEPS.GREETING);
      return;
    }
    addUser('Yes, book it!');
    setLoading(true);
    axios.post(`${api}/api/hospital/${data.hospitalId}/dept/${data.deptId}/token`, {
      patientName: data.name,
      phone: data.phone,
      priority: data.priority,
      source: 'chatbot'
    }).then(res => {
      setLoading(false);
      const eta = res.data.etaMinutes;
      addBot(`✅ All done! Your token number is **${res.data.tokenNumber}** for ${data.deptName} at ${data.hospitalName}.${eta ? ` Estimated wait: ~${eta} min.` : ''} An SMS confirmation has been sent if available.`);
      addBot(`You can check live status anytime at: /token-status?tokenNumber=${res.data.tokenNumber}&deptId=${data.deptId}`);
      setStep(STEPS.DONE);
    }).catch(() => {
      setLoading(false);
      addBot('Sorry, booking failed. Please try again or use the form on this page.');
      setStep(STEPS.CONFIRM);
    });
  }

  function startOver() {
    setMessages([{ from: 'bot', text: "Sure! Let's book another token. Which hospital would you like to visit?" }]);
    setData({ hospitalId: '', hospitalName: '', deptId: '', deptName: '', name: '', phone: '', priority: 'normal' });
    if (hospitals.length === 1) {
      chooseHospital(hospitals[0]);
    } else {
      setStep(STEPS.HOSPITAL);
    }
  }

  function handleEnter(e) {
    if (e.key !== 'Enter') return;
    if (step === STEPS.NAME) submitName();
    else if (step === STEPS.PHONE) submitPhone();
  }

  return (
    <>
      {/* Floating toggle button */}
      <button
        onClick={() => setOpen(o => !o)}
        className="fixed bottom-5 right-5 z-50 w-14 h-14 rounded-full bg-primary text-white shadow-lg flex items-center justify-center text-2xl hover:scale-105 transition-transform"
        aria-label="Open chat assistant"
      >
        {open ? '✕' : '💬'}
      </button>

      {/* Chat window */}
      {open && (
        <div className="fixed bottom-24 right-5 z-50 w-80 sm:w-96 h-[28rem] bg-white rounded-2xl shadow-2xl border flex flex-col overflow-hidden">
          {/* Header */}
          <div className="bg-primary text-white px-4 py-3 flex items-center gap-2">
            <span className="text-xl">🤖</span>
            <div>
              <div className="font-semibold text-sm">HQS Assistant</div>
              <div className="text-xs opacity-80">Book your token by chat</div>
            </div>
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-2 bg-gray-50">
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.from === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] px-3 py-2 rounded-2xl text-sm whitespace-pre-wrap ${
                  m.from === 'user' ? 'bg-primary text-white rounded-br-sm' : 'bg-white border text-gray-700 rounded-bl-sm shadow-sm'
                }`}>
                  {m.text}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-start">
                <div className="bg-white border rounded-2xl rounded-bl-sm shadow-sm px-3 py-2 text-sm text-gray-400">
                  typing…
                </div>
              </div>
            )}
          </div>

          {/* Action area */}
          <div className="border-t p-3 bg-white space-y-2">
            {step === STEPS.GREETING && (
              <button onClick={startBooking} disabled={loading}
                className="w-full bg-primary text-white py-2 rounded-lg text-sm font-medium disabled:opacity-60">
                Yes, book a token
              </button>
            )}

            {step === STEPS.HOSPITAL && (
              <div className="flex flex-col gap-2 max-h-32 overflow-y-auto">
                {hospitals.map(h => (
                  <button key={h._id} onClick={() => chooseHospital(h)} disabled={loading}
                    className="text-left text-sm px-3 py-2 rounded-lg border hover:border-primary hover:bg-teal-50">
                    🏥 {h.name}
                  </button>
                ))}
              </div>
            )}

            {step === STEPS.DEPARTMENT && (
              <div className="flex flex-col gap-2 max-h-32 overflow-y-auto">
                {depts.map(dept => (
                  <button key={dept._id} onClick={() => chooseDept(dept)} disabled={loading}
                    className="text-left text-sm px-3 py-2 rounded-lg border hover:border-primary hover:bg-teal-50">
                    {dept.name} {dept.avgServiceSeconds ? `(~${Math.ceil(dept.avgServiceSeconds / 60)} min/token)` : ''}
                  </button>
                ))}
              </div>
            )}

            {step === STEPS.NAME && (
              <div className="flex gap-2">
                <input
                  autoFocus
                  className="flex-1 border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary outline-none"
                  placeholder="Full name"
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={handleEnter}
                />
                <button onClick={submitName} className="bg-primary text-white px-3 py-2 rounded-lg text-sm">Send</button>
              </div>
            )}

            {step === STEPS.PHONE && (
              <div className="flex gap-2">
                <input
                  autoFocus
                  className="flex-1 border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary outline-none"
                  placeholder="10-digit mobile number"
                  maxLength={10}
                  value={input}
                  onChange={e => setInput(e.target.value.replace(/\D/g, ''))}
                  onKeyDown={handleEnter}
                />
                <button onClick={submitPhone} className="bg-primary text-white px-3 py-2 rounded-lg text-sm">Send</button>
              </div>
            )}

            {step === STEPS.PRIORITY && (
              <div className="flex gap-2">
                <button onClick={() => choosePriority('normal')} className="flex-1 text-sm px-2 py-2 rounded-lg border hover:border-primary">Normal</button>
                <button onClick={() => choosePriority('elderly')} className="flex-1 text-sm px-2 py-2 rounded-lg border border-amber-300 text-amber-600 hover:bg-amber-50">Elderly</button>
                <button onClick={() => choosePriority('emergency')} className="flex-1 text-sm px-2 py-2 rounded-lg border border-red-300 text-red-600 hover:bg-red-50">Emergency</button>
              </div>
            )}

            {step === STEPS.CONFIRM && (
              <div className="space-y-2">
                <div className="text-xs text-gray-500 bg-gray-50 rounded-lg p-2 leading-relaxed">
                  <strong>Hospital:</strong> {data.hospitalName}<br />
                  <strong>Department:</strong> {data.deptName}<br />
                  <strong>Name:</strong> {data.name}<br />
                  <strong>Phone:</strong> {data.phone}<br />
                  <strong>Priority:</strong> <span className="capitalize">{data.priority}</span>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => confirmBooking(true)} disabled={loading}
                    className="flex-1 bg-primary text-white py-2 rounded-lg text-sm font-medium disabled:opacity-60">
                    {loading ? 'Booking…' : 'Confirm & Book'}
                  </button>
                  <button onClick={() => confirmBooking(false)} disabled={loading}
                    className="px-3 py-2 rounded-lg border text-sm text-gray-600">Cancel</button>
                </div>
              </div>
            )}

            {step === STEPS.DONE && (
              <button onClick={startOver} className="w-full bg-primary text-white py-2 rounded-lg text-sm font-medium">
                Book another token
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
