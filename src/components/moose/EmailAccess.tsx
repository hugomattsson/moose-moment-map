import { useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
export function EmailAccess({ onSignedIn }: { onSignedIn: () => void }) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin'); const [email,setEmail] = useState(''); const [password,setPassword] = useState(''); const [busy,setBusy]=useState(false); const [message,setMessage]=useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMessage('');
    try {
      if (mode === 'forgot') { const {error} = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` }); if(error) throw error; setMessage('Check your email for a password reset link.'); }
      else if (mode === 'signup') { const {data,error} = await supabase.auth.signUp({email,password,options:{emailRedirectTo:window.location.origin}}); if(error) throw error; if(data.session) onSignedIn(); else setMessage('Check your email to confirm your account, then sign in here. Your report stays open in this tab.'); }
      else { const {error} = await supabase.auth.signInWithPassword({email,password}); if(error) throw error; onSignedIn(); }
    } catch { setMessage(mode === 'signin' ? 'Couldn’t sign in. Check your email and password, and confirm your email first.' : 'Couldn’t complete this request. Please try again.'); }
    finally {setBusy(false);}
  }
  return <div className="email-access"><h3>{mode==='signup'?'Create an account':mode==='forgot'?'Reset your password':'Sign in to send your report'}</h3><p>Your report stays here while you sign in. No profile is needed.</p><form onSubmit={submit}><label>Email<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label>{mode!=='forgot'&&<label>Password<input type="password" minLength={8} autoComplete={mode==='signup'?'new-password':'current-password'} required value={password} onChange={e=>setPassword(e.target.value)}/></label>}<button className="primary-button" disabled={busy}>{busy?'Please wait…':mode==='signup'?'Create account':mode==='forgot'?'Send reset link':'Sign in'}</button></form>{message&&<p role="status">{message}</p>}<div className="access-options"><button onClick={()=>{setMode(mode==='signup'?'signin':'signup');setMessage('');}}>{mode==='signup'?'Already have an account? Sign in':'Create an account'}</button><button onClick={()=>{setMode(mode==='forgot'?'signin':'forgot');setMessage('');}}>{mode==='forgot'?'Back to sign in':'Forgot password?'}</button></div></div>;
}
