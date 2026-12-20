import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Activity, ArrowRight, ArrowUpRight, Check, ChevronDown, CircleHelp,
  Clock3, Gift, Hash, History, MessageCircle, MoreHorizontal,
  Play, Search, Settings2, ShieldCheck, Sparkles, Trophy,
  Users, WandSparkles, Youtube
} from "lucide-react";

type Participant = { name: string; message: string; time: string; eligible: boolean; color: string; authorChannelId?: string };
type ChatMessage = { name: string; message: string; time: string; color: string; id?: string };
type ConnectedStream = { videoId: string; title: string; channelTitle: string; liveChatId: string; status: "connected"; streamSessionId?: string; giveawaySessionId?: string };
type HistoryData = { streams: Array<{ id: string; video_title: string; channel_title: string; connected_at: string }>; giveaways: Array<{ id: string; stream_session_id: string; prize: string; keyword: string; status: string; created_at: string; completed_at: string | null }>; winners: Array<{ id: string; giveaway_session_id: string; draw_order: number; drawn_at: string; entry: { display_name: string; youtube_author_channel_id: string } | null }> };
const API_BASE_URL = (import.meta as ImportMeta & { env: { VITE_API_BASE_URL?: string } }).env.VITE_API_BASE_URL ?? "";

const initialParticipants: Participant[] = [
  { name: "KacperYT", message: "!join", time: "21:42:08", eligible: true, color: "violet" },
  { name: "MatiLive", message: "!join", time: "21:42:11", eligible: true, color: "blue" },
  { name: "Pixel_plays", message: "!join", time: "21:42:14", eligible: true, color: "orange" },
  { name: "natalia.exe", message: "hejka wszystkim", time: "21:42:17", eligible: false, color: "pink" },
  { name: "xRafcio", message: "!join", time: "21:42:19", eligible: true, color: "green" },
  { name: "OskarGaming", message: "!join", time: "21:42:22", eligible: true, color: "cyan" },
  { name: "kubuś_2009", message: "siema", time: "21:42:25", eligible: false, color: "yellow" },
  { name: "ZiomQ", message: "!join", time: "21:42:29", eligible: true, color: "red" },
  { name: "MikołajTV", message: "!join", time: "21:42:33", eligible: true, color: "indigo" },
];

const initialChat: ChatMessage[] = [
  { name: "KacperYT", message: "siemaaa 🔥", time: "21:42", color: "violet" },
  { name: "MatiLive", message: "!join", time: "21:42", color: "blue" },
  { name: "Pixel_plays", message: "ale fajny stream", time: "21:42", color: "orange" },
  { name: "natalia.exe", message: "powodzenia wszystkim 💜", time: "21:42", color: "pink" },
  { name: "xRafcio", message: "!join", time: "21:42", color: "green" },
  { name: "OskarGaming", message: "!join", time: "21:42", color: "cyan" },
  { name: "kubuś_2009", message: "kiedy kolejny turniej?", time: "21:42", color: "yellow" },
  { name: "ZiomQ", message: "!join", time: "21:42", color: "red" },
  { name: "MikołajTV", message: "!join", time: "21:42", color: "indigo" },
];

const colorClass = (color: string) => `avatar-${color}`;

function App() {
  const [participants, setParticipants] = useState(initialParticipants);
  const [chat, setChat] = useState(initialChat);
  const [streamUrl, setStreamUrl] = useState("");
  const [connectedStream, setConnectedStream] = useState<ConnectedStream | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [chatPolling, setChatPolling] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "eligible" | "other">("all");
  const [keyword, setKeyword] = useState("!join");
  const [prize, setPrize] = useState("Karta podarunkowa 50 zł");
  const [animation, setAnimation] = useState<"wheel" | "case">("wheel");
  const [duration, setDuration] = useState("8");
  const [noRepeat, setNoRepeat] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  const [notice, setNotice] = useState("");
  const [showKeyword, setShowKeyword] = useState(true);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyData, setHistoryData] = useState<HistoryData | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function initializeSession() {
      try {
        const savedToken = window.sessionStorage.getItem("streamdraw_session_token");
        if (savedToken && /^[a-f0-9]{64}$/.test(savedToken)) {
          if (!cancelled) {
            setSessionToken(savedToken);
            setSessionStatus("ready");
          }
          return;
        }

        const response = await fetch(API_BASE_URL + "/api/session", { method: "POST" });
        if (!response.ok) throw new Error("Session endpoint unavailable");
        const result = await response.json() as { sessionToken?: string };
        if (!result.sessionToken || !/^[a-f0-9]{64}$/.test(result.sessionToken)) {
          throw new Error("Invalid session response");
        }
        window.sessionStorage.setItem("streamdraw_session_token", result.sessionToken);
        if (!cancelled) {
          setSessionToken(result.sessionToken);
          setSessionStatus("ready");
        }
      } catch {
        if (!cancelled) setSessionStatus("unavailable");
      }
    }
    void initializeSession();
    return () => { cancelled = true; };
  }, []);

  async function openHistory() {
    setHistoryOpen(true);
    if (!sessionToken) {
      setNotice("Nie udało się przygotować prywatnej sesji. Sprawdź konfigurację API i Supabase.");
      return;
    }
    setHistoryLoading(true);
    try {
      const response = await fetch(API_BASE_URL + "/api/history", {
        headers: { Authorization: "Bearer " + sessionToken },
      });
      const result = await response.json() as Partial<HistoryData> & { message?: string };
      if (!response.ok) {
        setNotice(result.message ?? "Nie udało się pobrać historii losowań.");
        return;
      }
      setHistoryData({ streams: result.streams ?? [], giveaways: result.giveaways ?? [], winners: result.winners ?? [] });
    } catch {
      setNotice("Nie można połączyć się z historią StreamDraw. Sprawdź API.");
    } finally {
      setHistoryLoading(false);
    }
  }

  async function handleDraw() {
    if (!sessionToken || !connectedStream?.giveawaySessionId) {
      setNotice("Najpierw połącz transmisję z aktywną sesją StreamDraw.");
      return;
    }
    try {
      const response = await fetch(API_BASE_URL + "/api/giveaways/draw", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + sessionToken },
        body: JSON.stringify({ giveawaySessionId: connectedStream.giveawaySessionId, count: 1 }),
      });
      const result = await response.json() as {
        winners?: Array<{ display_name: string; draw_order: number }>;
        message?: string;
      };
      if (!response.ok) {
        setNotice(result.message ?? "Nie udało się wylosować zwycięzcy.");
        return;
      }
      const winner = result.winners?.[0];
      setNotice(winner ? "Zwycięzca: " + winner.display_name : "Nie znaleziono zwycięzcy.");
    } catch {
      setNotice("Nie można połączyć się z usługą losowania. Spróbuj ponownie.");
    }
  }

  const eligibleCount = participants.filter((person) => person.eligible).length;
  const filteredParticipants = useMemo(() => participants.filter((person) => {
    const matchesQuery = person.name.toLowerCase().includes(query.toLowerCase());
    const matchesFilter = filter === "all" || (filter === "eligible" ? person.eligible : !person.eligible);
    return matchesQuery && matchesFilter;
  }), [participants, query, filter]);

  async function handleConnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setConnectedStream(null);
    setConnecting(true);

    try {
      const response = await fetch(API_BASE_URL + "/api/youtube/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: streamUrl.trim() }),
      });
      const result = await response.json() as ConnectedStream & { error?: string; message?: string };

      if (!response.ok) {
        setNotice(result.message ?? "Nie udało się zweryfikować transmisji. Sprawdź link i spróbuj ponownie.");
        return;
      }

      let savedStreamSessionId: string | undefined;
      let savedGiveawaySessionId: string | undefined;
      if (sessionToken) {
        try {
          const streamResponse = await fetch(API_BASE_URL + "/api/streams", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + sessionToken },
            body: JSON.stringify({
              videoId: result.videoId,
              liveChatId: result.liveChatId,
              title: result.title,
              channelTitle: result.channelTitle,
            }),
          });
          const streamData = await streamResponse.json() as { streamSessionId?: string };
          if (streamResponse.ok && streamData.streamSessionId) {
            savedStreamSessionId = streamData.streamSessionId;
            const giveawayResponse = await fetch(API_BASE_URL + "/api/giveaways", {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: "Bearer " + sessionToken },
              body: JSON.stringify({
                streamSessionId: savedStreamSessionId,
                prize,
                keyword,
                animation,
                durationSeconds: Number(duration),
                noRepeat,
              }),
            });
            const giveawayData = await giveawayResponse.json() as { giveawaySessionId?: string };
            if (giveawayResponse.ok) savedGiveawaySessionId = giveawayData.giveawaySessionId;
          }
        } catch {
          // The live chat can still be used if history storage is temporarily unavailable.
        }
      }

      setParticipants([]);
      setChat([]);
      setConnectedStream({ ...result, streamSessionId: savedStreamSessionId, giveawaySessionId: savedGiveawaySessionId });
      setNotice(savedStreamSessionId
        ? "Połączono z transmisją. Sesja i konfiguracja losowania zostały zapisane w historii."
        : "Połączono z transmisją. Historia nie została zapisana — sprawdź połączenie z Supabase.");
    } catch {
      setNotice("Nie można połączyć się z API StreamDraw. Sprawdź adres backendu i spróbuj ponownie.");
    } finally {
      setConnecting(false);
    }
  }


  useEffect(() => {
    if (!connectedStream) {
      setChatPolling(false);
      return;
    }

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pageToken: string | null = null;
    setChatPolling(true);

    const poll = async () => {
      try {
        const response = await fetch(API_BASE_URL + "/api/youtube/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ liveChatId: connectedStream.liveChatId, pageToken }),
        });
        const result = await response.json() as {
          messages?: Array<{ id: string; authorChannelId: string; authorName: string; text: string; publishedAt: string }>;
          nextPageToken?: string | null;
          pollingIntervalMillis?: number;
          message?: string;
        };

        if (!response.ok) {
          if (!stopped) {
            setNotice(result.message ?? "Nie udało się odczytać czatu YouTube.");
            setChatPolling(false);
          }
          return;
        }

        if (stopped) return;
        pageToken = result.nextPageToken ?? pageToken;
        const incoming = result.messages ?? [];
        const colors = ["violet", "blue", "orange", "pink", "green", "cyan", "yellow", "red", "indigo"];
        const timestamp = (value: string) => {
          const date = new Date(value);
          return Number.isNaN(date.getTime()) ? "--:--" : date.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
        };

        if (incoming.length) {
          if (sessionToken && connectedStream.giveawaySessionId) {
            const entryByChannel = new Map<string, { youtubeAuthorChannelId: string; displayName: string; lastMessage: string; eligible: boolean }>();
            for (const item of incoming) {
              if (!item.authorChannelId) continue;
              entryByChannel.set(item.authorChannelId, {
                youtubeAuthorChannelId: item.authorChannelId,
                displayName: item.authorName,
                lastMessage: item.text,
                eligible: item.text.trim().toLocaleLowerCase() === keyword.trim().toLocaleLowerCase(),
              });
            }
            if (entryByChannel.size) {
              void fetch(API_BASE_URL + "/api/giveaways/entries", {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: "Bearer " + sessionToken },
                body: JSON.stringify({
                  giveawaySessionId: connectedStream.giveawaySessionId,
                  entries: Array.from(entryByChannel.values()),
                }),
              }).catch(() => undefined);
            }
          }
          setChat((previous) => {
            const known = new Set(previous.map((item) => item.id).filter(Boolean));
            const fresh = incoming.filter((item) => !known.has(item.id)).map((item, index) => ({
              id: item.id,
              name: item.authorName,
              message: item.text,
              time: timestamp(item.publishedAt),
              color: colors[(previous.length + index) % colors.length],
            }));
            return [...previous, ...fresh].slice(-250);
          });

          setParticipants((previous) => {
            const byChannel = new Map(previous.map((person) => [person.authorChannelId, person]));
            for (const [index, item] of incoming.entries()) {
              if (!item.authorChannelId) continue;
              const existing = byChannel.get(item.authorChannelId);
              const eligible = item.text.trim().toLocaleLowerCase() === keyword.trim().toLocaleLowerCase();
              byChannel.set(item.authorChannelId, {
                name: item.authorName,
                message: item.text,
                time: timestamp(item.publishedAt),
                eligible: existing?.eligible || eligible,
                authorChannelId: item.authorChannelId,
                color: existing?.color ?? colors[(previous.length + index) % colors.length],
              });
            }
            return Array.from(byChannel.values());
          });
        }

        setNotice("");
        const delay = Math.min(Math.max(result.pollingIntervalMillis ?? 5000, 1000), 30000);
        timer = setTimeout(poll, delay);
      } catch {
        if (!stopped) {
          setNotice("Utracono połączenie z odczytem czatu. Spróbuję ponownie za chwilę.");
          timer = setTimeout(poll, 8000);
        }
      }
    };

    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [connectedStream, keyword, sessionToken]);
  function clearParticipants() {
    setParticipants([]);
    setNotice("Lista uczestników została wyczyszczona.");
  }

  return (
    <main className="dashboard-shell">
      <aside className="sidebar">
        <a className="brand dashboard-brand" href="/" aria-label="StreamDraw — strona główna">
          <span className="brand-mark"><Sparkles size={17} /></span>
          <span>stream<span className="brand-accent">draw</span></span>
        </a>
        <div className="workspace-label">WORKSPACE</div>
        <div className="workspace-card">
          <div className="workspace-avatar">P</div>
          <div><strong>Panel streamera</strong><small>Tryb demonstracyjny</small></div>
          <ChevronDown size={14} />
        </div>
        <div className="sidebar-label">MENU GŁÓWNE</div>
        <nav className="side-nav">
          <a className="active" href="#panel"><Activity size={17} /> Panel losowania</a>
          <a href="#uczestnicy"><Users size={17} /> Uczestnicy <span className="nav-count">{eligibleCount}</span></a>
          <a href="#czat"><MessageCircle size={17} /> Czat na żywo</a>
          <a href="#historia" onClick={(event) => { event.preventDefault(); void openHistory(); }}><History size={17} /> Historia losowań</a>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-security"><ShieldCheck size={17} /><div><strong>{sessionStatus === "ready" ? "Prywatna sesja" : "Sesja StreamDraw"}</strong><small>{sessionStatus === "ready" ? "Aktywna w tej karcie" : sessionStatus === "loading" ? "Łączenie..." : "API niedostępne"}</small></div></div>
          <a className="sidebar-github" href="https://github.com/p1kaczowyyy-alt/StreamDraw" target="_blank" rel="noreferrer">Otwórz GitHub <ArrowUpRight size={14} /></a>
          <div className="sidebar-version">STREAMDRAW <span>v0.1.0</span></div>
        </div>
      </aside>

      <section className="dashboard-main" id="panel">
        <header className="dashboard-header">
          <div className="breadcrumbs"><span>Workspace</span><span>/</span><strong>Panel losowania</strong></div>
          <div className="header-actions">
            <span className="demo-pill"><i /> DEMO</span>
            <button className="icon-button" aria-label="Pomoc" onClick={() => setNotice("Wklej link do publicznego live'a. Prawdziwe połączenie z YouTube będzie dostępne po integracji API.")}><CircleHelp size={17} /></button>
            <div className="profile-chip"><span className="profile-avatar">P</span><span>Streamer</span><ChevronDown size={13} /></div>
          </div>
        </header>

        <div className="dashboard-content">
          <div className="page-heading">
            <div><div className="eyebrow dashboard-eyebrow"><span className="live-dot" /> TWOJE LOSOWANIE</div><h1>Panel losowania</h1><p>Zarządzaj uczestnikami i przygotuj losowanie dla swojej społeczności.</p></div>
            <button className="secondary-button" onClick={() => setNotice("Ustawienia konta nie są potrzebne — StreamDraw będzie działać bez logowania.")}><Settings2 size={16} /> Ustawienia</button>
          </div>

          {notice && <div className="notice-banner"><ShieldCheck size={16} /><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Zamknij komunikat">×</button></div>}

          {historyOpen && <section className="panel-card history-panel" id="historia">
            <div className="panel-heading"><div><h2><History size={17} /> Historia losowań</h2><p>Transmisje i zwycięzcy zapisani w tej przeglądarce</p></div><button className="more-button" aria-label="Zamknij historię" onClick={() => setHistoryOpen(false)}>×</button></div>
            {historyLoading ? <div className="history-empty">Wczytywanie historii...</div> : !historyData || historyData.giveaways.length === 0
              ? <div className="history-empty"><History size={24} /><strong>Brak zapisanych losowań</strong><span>Po zakończeniu pierwszego losowania pojawi się ono tutaj.</span></div>
              : <div className="history-list">
                {historyData.giveaways.map((giveaway) => {
                  const stream = historyData.streams.find((item) => item.id === giveaway.stream_session_id);
                  const winners = historyData.winners.filter((item) => item.giveaway_session_id === giveaway.id);
                  return <article className="history-item" key={giveaway.id}>
                    <div className="history-item-top"><div><strong>{giveaway.prize || "Losowanie bez nazwy nagrody"}</strong><span>{stream?.video_title ?? "Transmisja YouTube"}</span></div><span className={giveaway.status === "drawn" ? "history-status done" : "history-status"}>{giveaway.status === "drawn" ? "Zakończone" : giveaway.status === "closed" ? "Zamknięte" : "W toku"}</span></div>
                    <div className="history-meta"><span>{new Date(giveaway.created_at).toLocaleString("pl-PL")}</span><span>Kod: {giveaway.keyword}</span><span>{stream?.channel_title ?? "Kanał YouTube"}</span></div>
                    {winners.length > 0 && <div className="history-winners"><strong><Trophy size={14} /> Zwycięzcy</strong>{winners.map((winner) => <span key={winner.id}>{winner.draw_order}. {winner.entry?.display_name ?? "Użytkownik YouTube"}</span>)}</div>}
                  </article>;
                })}
              </div>}
          </section>}

          <form className="connect-card" onSubmit={handleConnect}>
            <div className="connect-icon"><Youtube size={21} /></div>
            <div className="connect-copy"><strong>Transmisja YouTube</strong><span>{connectedStream ? "Transmisja zweryfikowana — czat oczekuje na integrację." : "Wklej link do publicznego live’a, aby sprawdzić transmisję."}</span></div>
            <input aria-label="Link do transmisji" type="url" value={streamUrl} onChange={(event) => setStreamUrl(event.target.value)} placeholder="https://youtube.com/watch?v=..." maxLength={2048} required />
            <button type="submit" className="connect-button" disabled={connecting}>{connecting ? "Sprawdzanie..." : "Sprawdź transmisję"} <ArrowUpRight size={15} /></button>
          </form>

          <div className="stats-row">
            <div className="stat-card"><div className="stat-icon purple"><Users size={17} /></div><div><span>UCZESTNICY</span><strong>{eligibleCount}</strong><small>spełnia warunki</small></div><div className="stat-trend"><Activity size={14} /> DEMO</div></div>
            <div className="stat-card"><div className="stat-icon blue"><MessageCircle size={17} /></div><div><span>WIADOMOŚCI</span><strong>1 284</strong><small>odebrane na czacie</small></div></div>
            <div className="stat-card"><div className="stat-icon gold"><Trophy size={17} /></div><div><span>ZWYCIĘZCY</span><strong>3</strong><small>w tej transmisji</small></div></div>
            <div className="stat-card"><div className="stat-icon green"><Clock3 size={17} /></div><div><span>CZAS SESJI</span><strong>24:18</strong><small>przykładowy czas</small></div></div>
          </div>

          <div className="dashboard-grid">
            <section className="panel-card participants-panel" id="uczestnicy">
              <div className="panel-heading"><div><h2><Users size={17} /> Uczestnicy</h2><p>Osoby, które napisały na czacie</p></div><button className="more-button" aria-label="Więcej opcji" onClick={() => setNotice("Listę uczestników możesz wyczyścić przyciskiem w stopce tej sekcji.")}><MoreHorizontal size={19} /></button></div>
              <div className="participant-summary"><div><strong>{eligibleCount}</strong><span>zakwalifikowanych</span></div><div><strong>{participants.length - eligibleCount}</strong><span>pozostałych</span></div><div><strong>{participants.length}</strong><span>łącznie</span></div></div>
              <div className="search-box"><Search size={16} /><input placeholder="Szukaj użytkownika..." value={query} onChange={(event) => setQuery(event.target.value)} /><kbd>⌘ K</kbd></div>
              <div className="filter-tabs">
                <button className={filter === "all" ? "selected" : ""} onClick={() => setFilter("all")}>Wszyscy <span>{participants.length}</span></button>
                <button className={filter === "eligible" ? "selected" : ""} onClick={() => setFilter("eligible")}>Uczestnicy <span>{eligibleCount}</span></button>
                <button className={filter === "other" ? "selected" : ""} onClick={() => setFilter("other")}>Pozostali <span>{participants.length - eligibleCount}</span></button>
              </div>
              <div className="participant-list">
                {filteredParticipants.map((person) => <div className="participant-row" key={person.authorChannelId ?? person.name}>
                  <span className={`avatar ${colorClass(person.color)}`}>{person.name.slice(0, 1).toUpperCase()}</span>
                  <div className="participant-info"><strong>{person.name}</strong><span>{person.message}</span></div>
                  <span className={person.eligible ? "eligible-tag" : "not-eligible-tag"}>{person.eligible ? "Zakwalifikowany" : "Poza losowaniem"}</span>
                  <span className="participant-time">{person.time}</span>
                </div>)}
                {filteredParticipants.length === 0 && <div className="empty-state"><Users size={23} /><strong>Brak wyników</strong><span>Spróbuj zmienić wyszukiwanie lub filtr.</span></div>}
              </div>
              <div className="panel-footer"><span>{connectedStream ? "Dane z czatu na żywo" : "Lista demonstracyjna"} • {filteredParticipants.length} wyników</span><div><button onClick={clearParticipants}>Wyczyść</button><button onClick={() => { setParticipants(initialParticipants); setQuery(""); setFilter("all"); }}>Przywróć</button></div></div>
            </section>

            <section className="panel-card giveaway-panel">
              <div className="panel-heading"><div><h2><Gift size={17} /> Konfiguracja losowania</h2><p>Ustaw zasady i przygotuj losowanie</p></div><span className="draft-tag">SZKIC</span></div>
              <div className="form-section">
                <label htmlFor="prize">Nagroda <span>OPCJONALNIE</span></label>
                <div className="field-with-icon"><Gift size={16} /><input id="prize" value={prize} onChange={(event) => setPrize(event.target.value)} maxLength={80} placeholder="Np. karta podarunkowa" /></div>
              </div>
              <div className="form-section">
                <label htmlFor="keyword">Słowo kluczowe <span>WYMAGANE</span></label>
                <div className="field-with-icon keyword-field"><Hash size={16} /><input id="keyword" type={showKeyword ? "text" : "password"} value={keyword} onChange={(event) => setKeyword(event.target.value)} maxLength={24} placeholder="!join" /><button type="button" onClick={() => setShowKeyword(!showKeyword)}>{showKeyword ? "Widoczne" : "Ukryte"}</button></div>
                <small className="field-hint">Widzowie wpisują to słowo na czacie, aby dołączyć.</small>
              </div>
              <div className="form-section">
                <label>Animacja losowania</label>
                <div className="animation-options">
                  <button type="button" className={animation === "wheel" ? "animation-option chosen" : "animation-option"} onClick={() => setAnimation("wheel")}><span className="animation-art wheel-art"><span /></span><span><strong>Koło fortuny</strong><small>Klasyczne losowanie</small></span>{animation === "wheel" && <Check size={15} />}</button>
                  <button type="button" className={animation === "case" ? "animation-option chosen" : "animation-option"} onClick={() => setAnimation("case")}><span className="animation-art case-art"><Gift size={19} /></span><span><strong>Otwieranie skrzynki</strong><small>Efekt niespodzianki</small></span>{animation === "case" && <Check size={15} />}</button>
                </div>
              </div>
              <div className="form-two-cols">
                <div className="form-section"><label htmlFor="duration">Czas animacji</label><div className="select-wrap"><select id="duration" value={duration} onChange={(event) => setDuration(event.target.value)}><option value="5">5 sekund</option><option value="8">8 sekund</option><option value="10">10 sekund</option><option value="15">15 sekund</option></select><ChevronDown size={14} /></div></div>
                <div className="form-section"><label>Ustawienia</label><button type="button" className={noRepeat ? "toggle-setting enabled" : "toggle-setting"} onClick={() => setNoRepeat(!noRepeat)}><span className="toggle"><i /></span><span>Bez powtórzeń</span></button></div>
              </div>
              <div className="draw-preview">
                <div className="draw-preview-top"><span><WandSparkles size={15} /> Gotowe do losowania</span><span>{eligibleCount} osób</span></div>
                <div className="draw-stage"><div className="draw-orbit orbit-one" /><div className="draw-orbit orbit-two" /><div className="draw-emblem"><Sparkles size={27} /></div><div className="draw-stage-copy"><strong>{prize || "Twoja nagroda"}</strong><span>{animation === "wheel" ? "Koło fortuny" : "Otwieranie skrzynki"} • {duration}s</span></div></div>
                <button className="draw-button" type="button" onClick={() => { void handleDraw(); }} disabled={eligibleCount === 0}><Sparkles size={17} /> Losuj zwycięzcę <ArrowRight size={16} /></button>
                <p className="draw-security"><ShieldCheck size={13} /> W wersji produkcyjnej wynik będzie wybierany na serwerze.</p>
              </div>
            </section>

            <section className="panel-card chat-panel" id="czat">
              <div className="panel-heading"><div><h2><MessageCircle size={17} /> Czat YouTube</h2><p>Podgląd wiadomości z transmisji</p></div><span className="chat-live"><i /> {connectedStream ? (chatPolling ? "LIVE CHAT" : "ŁĄCZENIE") : "LIVE DEMO"}</span></div>
              <div className="chat-stream-info"><span className="youtube-small"><Youtube size={17} /></span><div><strong>{connectedStream?.title ?? "Letni stream z widzami 🔥"}</strong><small>{connectedStream ? connectedStream.channelTitle + " • transmisja zweryfikowana" : "Przykładowa transmisja • DEMO"}</small></div><button aria-label="Otwórz transmisję" onClick={() => connectedStream ? window.open("https://www.youtube.com/watch?v=" + connectedStream.videoId, "_blank", "noopener,noreferrer") : setNotice("To przykładowa transmisja — najpierw sprawdź link YouTube.")}><ArrowUpRight size={15} /></button></div>
              <div className="chat-messages">
                {chat.map((message, index) => <div className="chat-message" key={message.id ?? index}><span className={`avatar chat-avatar ${colorClass(message.color)}`}>{message.name.slice(0, 1).toUpperCase()}</span><div className="chat-message-content"><div><strong>{message.name}</strong><time>{message.time}</time></div><p className={message.message === "!join" ? "join-message" : ""}>{message.message}</p></div></div>)}
              </div>
              <div className="chat-controls"><label><input type="checkbox" checked={autoScroll} onChange={(event) => setAutoScroll(event.target.checked)} /> Automatyczne przewijanie</label><button onClick={() => { setConnectedStream(null); setNotice("Wklej ponownie link do transmisji, aby wznowić połączenie."); }}><Play size={13} /> Rozłącz</button></div>
            </section>
          </div>

          <footer className="dashboard-footer"><span><ShieldCheck size={14} /> Twoje prywatne dane pozostają chronione</span><span><span className="footer-dot" /> Wszystkie systemy działają</span><span>StreamDraw • 2026</span></footer>
        </div>
      </section>
    </main>
  );
}

export default App;
