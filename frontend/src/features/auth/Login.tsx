import { useState, type FormEvent } from 'react';
import { api } from '../../api/client';

const CODES = [
  ['+977', 'Nepal'], ['+91', 'India'], ['+1', 'US / Canada'], ['+44', 'UK'], ['+61', 'Australia'],
  ['+971', 'UAE'], ['+65', 'Singapore'], ['+81', 'Japan'], ['+49', 'Germany'], ['+55', 'Brazil'],
];

export function Login({ onLogin, onCancel }: { onLogin: (phone: string) => void; onCancel: () => void }) {
  const [code, setCode] = useState('+977');
  const [number, setNumber] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const digits = number.replace(/\D/g, '');
    const phone = code + digits;
    if (digits.length < 6 || phone.length > 16) return setError('Enter a valid mobile number.');
    setBusy(true);
    try {
      onLogin((await api.login(phone)).phone);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <form className="card dialog" onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="login-title">
        <h2 id="login-title">Log in to continue</h2>
        <p className="muted">Enter your mobile number. No password or code needed.</p>
        <label htmlFor="phone">Mobile number</label>
        <div className="phone-row">
          <select aria-label="Country code" value={code} onChange={(e) => setCode(e.target.value)}>
            {CODES.map(([value, country]) => (
              <option key={value} value={value}>{value} {country}</option>
            ))}
          </select>
          <input id="phone" type="tel" inputMode="numeric" autoComplete="tel-national" autoFocus
            value={number} onChange={(e) => { setNumber(e.target.value); setError(''); }} />
        </div>
        {error && <p className="notice error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Logging in…' : 'Continue'}</button>
        <button type="button" className="link" onClick={onCancel}>Not now</button>
      </form>
    </div>
  );
}
