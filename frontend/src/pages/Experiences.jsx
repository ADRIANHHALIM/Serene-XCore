import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { http } from '../utils/httpClient';

const roles = { dentist: 'Dokter gigi', student: 'Mahasiswa' };

export default function Experiences() {
  const [stories, setStories] = useState(null);
  const [failed, setFailed] = useState(false);
  const [role, setRole] = useState('dentist');
  const [status, setStatus] = useState('');
  const dialog = useRef(null);
  const track = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const { data } = await http.get('/experiences', { signal: controller.signal, timeout: 8000 });
        if (!Array.isArray(data)) throw new Error('Invalid response');
        setStories(data);
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        pending = false;
      }
    }
    refresh();
    const interval = window.setInterval(refresh, 5000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setStatus('sending');
    try {
      const response = await http.post('/experiences', {
        role, name: fields.get('name'), story: fields.get('story'), email: fields.get('email'),
      }, { timeout: 10000 });
      if (response.status !== 204) throw new Error('Unexpected response');
      setStatus('saved');
    } catch (error) {
      setStatus(error.response?.status === 400 ? 'invalid' : 'error');
    }
  }

  function open(selectedRole) {
    setRole(selectedRole);
    setStatus('');
    dialog.current.showModal();
  }

  function move(direction) {
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    track.current.scrollBy({ left: direction * track.current.clientWidth, behavior });
  }

  return <section className="lp-experiences" aria-labelledby="experience-heading">
    <div className="lp-wrap">
      <h2 id="experience-heading">Pengalaman dokter gigi dan mahasiswa</h2>
      <p>Cerita dari pengguna Serene X-Core tentang membaca radiografi, merencanakan perawatan, dan meninjau kasus.</p>
      <div className="lp-story-actions">
        <button type="button" onClick={() => open('dentist')}>Isi form dokter gigi</button>
        <button type="button" onClick={() => open('student')}>Isi form mahasiswa</button>
      </div>
      {!stories?.length && <p className="lp-story-empty" role="status">
        {failed ? 'Cerita belum bisa dimuat. Halaman akan mencoba lagi.' :
          stories ? 'Belum ada cerita yang diterbitkan.' : 'Memuat cerita…'}
      </p>}
      {!!stories?.length && <>
        <ul className="lp-story-track" ref={track} aria-label="Cerita pengguna" tabIndex={0}>
          {stories.map(({ name, story, role: authorRole }) => <li key={JSON.stringify([name, story, authorRole])}>
            <blockquote>{story}</blockquote>
            <footer><strong>{name}</strong><span>{roles[authorRole]}</span></footer>
          </li>)}
        </ul>
        {stories.length > 1 && <div className="lp-story-controls">
          <button onClick={() => move(-1)} aria-label="Cerita sebelumnya"><ArrowLeft size={19}/></button>
          <button onClick={() => move(1)} aria-label="Cerita berikutnya"><ArrowRight size={19}/></button>
        </div>}
      </>}
    </div>
    <dialog ref={dialog} aria-labelledby="story-form-heading" onCancel={event => {
      if (status === 'sending') event.preventDefault();
    }}>
      <button type="button" className="lp-story-close" disabled={status === 'sending'} onClick={() => dialog.current.close()} aria-label="Tutup formulir"><X/></button>
      <h3 id="story-form-heading">Cerita {roles[role].toLowerCase()}</h3>
      {status === 'saved' ? <p role="status">Cerita tersimpan dan akan ditinjau sebelum ditampilkan.</p> :
        <form onSubmit={submit} key={role}>
          <label>Nama yang ditampilkan<input name="name" autoComplete="name" required maxLength={80}/></label>
          <label>Email<input name="email" type="email" autoComplete="email" maxLength={254} required/></label>
          <label>Pengalaman Anda<textarea name="story" rows={5} required maxLength={500}/></label>
          <p>Email bersifat privat. Jangan sertakan informasi pasien.</p>
          <small>Dengan mengirim, Anda setuju nama dan cerita ditampilkan setelah ditinjau.</small>
          <button type="submit" disabled={status === 'sending'}>{status === 'sending' ? 'Mengirim…' : 'Kirim cerita'}</button>
          {status === 'invalid' && <p role="alert">Masukkan nama, email yang valid, dan cerita Anda.</p>}
          {status === 'error' && <p role="alert">Layanan cerita belum tersedia. Isian Anda masih ada, silakan coba lagi nanti.</p>}
        </form>}
    </dialog>
  </section>;
}
