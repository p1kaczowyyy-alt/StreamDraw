import { useState } from "react";
import { ArrowRight, Check, ChevronDown, CircleHelp, Clapperboard, Github, ShieldCheck, Sparkles, Youtube } from "lucide-react";

function App() {
  const [liveUrl, setLiveUrl] = useState("");

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The real server-side validation and YouTube connection will be implemented in a later stage.
    // Do not call YouTube directly from the browser.
    if (!liveUrl.trim()) return;
    window.alert("Połączenie z YouTube dodamy w kolejnym etapie. Na razie przygotowujemy fundamenty StreamDraw.");
  }

  return (
    <main className="app-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />

      <header className="topbar">
        <a className="brand" href="/" aria-label="StreamDraw — strona główna">
          <span className="brand-mark"><Sparkles size={18} /></span>
          <span>stream<span className="brand-accent">draw</span></span>
        </a>
        <nav className="top-nav" aria-label="Nawigacja główna">
          <a href="#jak-dziala">Jak to działa</a>
          <a href="#bezpieczenstwo">Bezpieczeństwo</a>
          <a className="github-link" href="https://github.com/p1kaczowyyy-alt/StreamDraw" target="_blank" rel="noreferrer">
            <Github size={16} /> GitHub <ArrowRight size={14} />
          </a>
        </nav>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow"><span className="live-dot" /> LOSOWANIA DLA YOUTUBE LIVE</div>
          <h1>Losuj zwycięzców.<br /><span>Nie trać czasu.</span></h1>
          <p className="hero-description">
            Przejrzyste losowania dla Twojego live'a. Bez konta, bez zbędnych kroków — po prostu wklej link i zajmij się transmisją.
          </p>

          <form className="live-form" onSubmit={handleSubmit}>
            <label htmlFor="live-url">Link do transmisji YouTube</label>
            <div className="url-input-wrap">
              <Youtube size={20} className="youtube-icon" />
              <input
                id="live-url"
                type="url"
                inputMode="url"
                autoComplete="url"
                placeholder="https://youtube.com/watch?v=..."
                value={liveUrl}
                onChange={(event) => setLiveUrl(event.target.value)}
                maxLength={500}
                aria-describedby="url-hint"
              />
              <button type="submit" disabled={!liveUrl.trim()}>
                Otwórz panel <ArrowRight size={16} />
              </button>
            </div>
            <p id="url-hint" className="form-hint">Obsługujemy publiczne transmisje YouTube z dostępnym czatem.</p>
          </form>

          <div className="trust-row">
            <span><Check size={15} /> Bez logowania</span>
            <span><Check size={15} /> Bezpłatne losowania</span>
            <span><Check size={15} /> Bez klucza API od Ciebie</span>
          </div>
        </div>

        <div className="preview-wrap" aria-label="Podgląd panelu StreamDraw">
          <div className="preview-glow" />
          <div className="preview-card">
            <div className="preview-top">
              <div className="preview-brand"><span className="mini-mark"><Sparkles size={12} /></span> streamdraw</div>
              <span className="preview-status"><i /> PODGLĄD PANELU</span>
            </div>
            <div className="preview-stream">
              <div className="stream-thumb"><Clapperboard size={25} /></div>
              <div className="stream-meta"><strong>Letni stream z widzami 🔥</strong><span><span className="live-dot" /> Transmisja na żywo</span></div>
              <span className="viewer-count">LIVE</span>
            </div>
            <div className="preview-stats">
              <div><span>UCZESTNICY</span><strong>128</strong></div>
              <div><span>WIADOMOŚCI</span><strong>1 042</strong></div>
              <div><span>ZWYCIĘZCY</span><strong>3</strong></div>
            </div>
            <div className="preview-section-head"><strong>Uczestnicy losowania</strong><span>NA ŻYWO</span></div>
            <div className="preview-people">
              <div className="person"><span className="avatar avatar-a">K</span><span>KacperYT</span><b>!join</b></div>
              <div className="person"><span className="avatar avatar-b">M</span><span>MatiLive</span><b>!join</b></div>
              <div className="person"><span className="avatar avatar-c">P</span><span>Pixel_plays</span><b>!join</b></div>
            </div>
            <div className="preview-draw"><span><Sparkles size={15} /> Gotowy do losowania</span><button type="button" disabled>Losuj zwycięzcę</button></div>
            <div className="preview-foot"><ShieldCheck size={13} /> Podgląd przykładowy — dane demonstracyjne</div>
          </div>
          <div className="floating-note"><span className="floating-icon"><Sparkles size={15} /></span><span><strong>Fair play</strong><small>Losowanie po stronie serwera</small></span><Check size={16} className="floating-check" /></div>
        </div>
      </section>

      <section className="feature-strip" id="jak-dziala">
        <div className="feature"><span className="feature-icon"><Youtube size={19} /></span><div><strong>Połącz live'a</strong><p>Wklej link do publicznej transmisji.</p></div></div>
        <div className="feature"><span className="feature-icon"><Sparkles size={19} /></span><div><strong>Ustaw zasady</strong><p>Wybierz słowo kluczowe i nagrodę.</p></div></div>
        <div className="feature"><span className="feature-icon"><Clapperboard size={19} /></span><div><strong>Wylosuj zwycięzcę</strong><p>Pokaż wynik na streamie.</p></div></div>
      </section>

      <section className="security-note" id="bezpieczenstwo">
        <div className="security-icon"><ShieldCheck size={21} /></div>
        <div><strong>Bezpieczeństwo od samego początku</strong><p>Klucze API i prywatne dane pozostają na serwerze. Interfejs nie otrzymuje uprawnień administracyjnych.</p></div>
        <a href="https://github.com/p1kaczowyyy-alt/StreamDraw/blob/main/docs/SECURITY-ARCHITECTURE.md" target="_blank" rel="noreferrer">Zasady bezpieczeństwa <ArrowRight size={14} /></a>
      </section>

      <footer className="footer">
        <span>© 2026 StreamDraw</span>
        <span>Darmowe losowania dla społeczności YouTube</span>
        <a href="#jak-dziala">Jak to działa <ChevronDown size={13} /></a>
      </footer>
    </main>
  );
}

export default App;
