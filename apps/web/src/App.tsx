import { escapeCsvCell } from "./csv.ts";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Activity, ArrowRight, ArrowUpRight, Check, ChevronDown, CircleHelp, LogOut,
  Clock3, Gift, Hash, History, MessageCircle, MoreHorizontal,
  Search, ShieldCheck, Sparkles, Trophy, X, KeyRound, LogIn,
  Users, WandSparkles, Youtube, MonitorPlay, Copy
} from "lucide-react";

type Participant = { name: string; message: string; time: string; eligible: boolean; color: string; authorChannelId?: string };
type ChatMessage = { name: string; message: string; time: string; color: string; id?: string };
type ConnectedStream = { videoId: string; title: string; channelTitle: string; liveChatId: string; streamSessionId: string; status: "connected" };
type HistoryGiveawayState = { giveaway: { id: string; prize: string; keyword: string; animation: "wheel" | "case"; duration_seconds: number; no_repeat: boolean; status: string }; entries: Array<{ channelId: string; displayName: string; message: string; eligible: boolean; firstSeenAt: string }>; winners: Array<{ displayName: string; drawOrder: number; drawnAt: string }> };
const API_BASE_URL = (import.meta as ImportMeta & { env: { VITE_API_BASE_URL?: string } }).env.VITE_API_BASE_URL ?? "";

const colorClass = (color: string) => `avatar-${color}`;

function DashboardApp() {
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const participantSearchRef = useRef<HTMLInputElement>(null);
  const seenChatMessageIds = useRef(new Set<string>());
  const syncedParticipants = useRef(new Map<string, string>());
  const syncedGiveawayId = useRef("");
  const participantSyncQueue = useRef<Promise<void>>(Promise.resolve());
  const drawingLock = useRef(false);
  const connectionLock = useRef(false);
  const disconnectLock = useRef(false);
  const participantSyncGeneration = useRef(0);
  const clearingGiveawayId = useRef("");
  const historyRequestId = useRef(0);
  const [sessionToken, setSessionToken] = useState(() => localStorage.getItem("streamdraw_session") ?? "");
  const [giveawaySessionId, setGiveawaySessionId] = useState("");
  const [drawing, setDrawing] = useState(false);
  const [winner, setWinner] = useState<{ display_name: string; draw_order: number } | null>(null);
  const [currentWinners, setCurrentWinners] = useState<Array<{ display_name: string; draw_order: number }>>([]);
  const [history, setHistory] = useState<Array<{ id: string; youtube_video_id?: string; youtube_live_chat_id?: string; video_title: string; channel_title: string; connected_at?: string; disconnected_at?: string | null; giveaways: Array<{ id: string; prize: string; keyword?: string; status: string; created_at: string; winners?: Array<{ id: string; display_name: string; draw_order: number; drawn_at: string }> }> }>>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [expandedHistoryId, setExpandedHistoryId] = useState("");
  const [historyDetails, setHistoryDetails] = useState<Record<string, HistoryGiveawayState>>({});
  const [historyDetailLoading, setHistoryDetailLoading] = useState("");
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyStatusFilter, setHistoryStatusFilter] = useState<"all" | "open" | "drawn">("all");
  const [streamUrl, setStreamUrl] = useState("");
  const [connectedStream, setConnectedStream] = useState<ConnectedStream | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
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
  const [overlayUrl, setOverlayUrl] = useState("");
  const [creatingOverlay, setCreatingOverlay] = useState(false);
  const [revokingOverlay, setRevokingOverlay] = useState(false);
  const [copyingOverlay, setCopyingOverlay] = useState(false);

  const eligibleCount = participants.filter((person) => person.eligible).length;
  const winnerCount = history.reduce((total, stream) => total + stream.giveaways.reduce((count, giveaway) => count + (giveaway.winners?.length ?? 0), 0), 0);
  const visibleHistory = history.map((stream) => ({
    ...stream,
    giveaways: stream.giveaways.filter((giveaway) => {
      const term = historyQuery.trim().toLocaleLowerCase();
      const matchesQuery = !term || [stream.video_title, stream.channel_title, giveaway.prize, giveaway.keyword ?? "", ...(giveaway.winners ?? []).map((item) => item.display_name)]
        .some((value) => value.toLocaleLowerCase().includes(term));
      const matchesStatus = historyStatusFilter === "all" || giveaway.status === historyStatusFilter;
      return matchesQuery && matchesStatus;
    }),
  })).filter((stream) => stream.giveaways.length > 0);
  async function toggleHistoryDetails(giveawayId: string) {
    if (expandedHistoryId === giveawayId) {
      setExpandedHistoryId("");
      return;
    }
    setExpandedHistoryId(giveawayId);
    if (historyDetails[giveawayId] || historyDetailLoading === giveawayId) return;
    setHistoryDetailLoading(giveawayId);
    try {
      const details = await authorizedFetch(
        "/api/giveaway/state?giveawaySessionId=" + encodeURIComponent(giveawayId),
        undefined,
        "GET",
      ) as HistoryGiveawayState;
      setHistoryDetails((previous) => ({ ...previous, [giveawayId]: details }));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Nie udało się pobrać szczegółów losowania.");
      setExpandedHistoryId("");
    } finally {
      setHistoryDetailLoading("");
    }
  }

  async function copyCurrentWinners() {
    if (!currentWinners.length) return;
    const names = [...currentWinners]
      .sort((a, b) => a.draw_order - b.draw_order)
      .map((item) => item.draw_order + ". " + item.display_name)
      .join("\n");
    try {
      await navigator.clipboard.writeText(names);
      setNotice("Skopiowano listę zwycięzców tej rundy.");
    } catch {
      setNotice("Nie udało się skopiować listy. Sprawdź uprawnienia schowka przeglądarki.");
    }
  }

  async function copyHistoryWinners(giveawayId: string) {
    const details = historyDetails[giveawayId];
    if (!details?.winners.length) {
      setNotice("To losowanie nie ma zapisanych zwycięzców.");
      return;
    }
    const names = [...details.winners]
      .sort((a, b) => a.drawOrder - b.drawOrder)
      .map((item) => item.drawOrder + ". " + item.displayName)
      .join("\n");
    try {
      await navigator.clipboard.writeText(names);
      setNotice("Skopiowano listę zwycięzców.");
    } catch {
      setNotice("Nie udało się skopiować listy. Sprawdź uprawnienia schowka przeglądarki.");
    }
  }

  function exportHistoryCsv(giveawayId: string) {
    const details = historyDetails[giveawayId];
    if (!details) return;
    const quote = escapeCsvCell;
    const rows = [
      ["Typ", "Pozycja", "Nazwa", "Wiadomość", "Zakwalifikowany", "Data"],
      ...details.entries.map((entry) => ["Uczestnik", "", entry.displayName, entry.message, entry.eligible ? "Tak" : "Nie", entry.firstSeenAt]),
      ...details.winners.map((item) => ["Zwycięzca", item.drawOrder, item.displayName, "", "Tak", item.drawnAt]),
    ];
    const csv = "\uFEFF" + rows.map((row) => row.map(quote).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "streamdraw-" + giveawayId + ".csv";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice("Wyeksportowano uczestników i zwycięzców do pliku CSV.");
  }

  async function ensureSession() {
    const existingToken = sessionToken || localStorage.getItem("streamdraw_session") || "";
    if (existingToken) return existingToken;
    let response: Response;
    try {
      response = await fetch(API_BASE_URL + "/api/session", { method: "POST" });
    } catch {
      throw new Error("Nie można połączyć się z serwerem StreamDraw. Sprawdź internet i spróbuj ponownie.");
    }
    let data: { sessionToken?: string; message?: string };
    try {
      data = await response.json() as typeof data;
    } catch {
      throw new Error("Serwer nie zwrócił prawidłowej odpowiedzi podczas tworzenia sesji.");
    }
    if (!response.ok || !data.sessionToken) throw new Error(data.message ?? "Nie udało się utworzyć prywatnej sesji.");
    localStorage.setItem("streamdraw_session", data.sessionToken);
    setSessionToken(data.sessionToken);
    return data.sessionToken;
  }

  async function authorizedFetch(path: string, body?: unknown, method = "POST", signal?: AbortSignal) {
    const send = async (token: string) => {
      try {
        return await fetch(API_BASE_URL + path, {
          method,
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          ...(signal ? { signal } : {}),
        });
      } catch {
        throw new Error("Nie można połączyć się z serwerem StreamDraw. Sprawdź internet i spróbuj ponownie.");
      }
    };

    let token = sessionToken || localStorage.getItem("streamdraw_session") || "";
    if (!token) token = await ensureSession();
    let response = await send(token);
    let data: { message?: string; error?: string; [key: string]: unknown };
    try { data = await response.json() as typeof data; }
    catch { throw new Error("Serwer zwrócił nieprawidłową odpowiedź. Spróbuj ponownie za chwilę."); }

    if (!response.ok && (response.status === 401 || data.error === "UNAUTHORIZED" || data.error === "SESSION_EXPIRED")) {
      localStorage.removeItem("streamdraw_session");
      setSessionToken("");
      // A stale token is replaced once; never retry a request indefinitely.
      token = await (async () => {
        let sessionResponse: Response;
        try { sessionResponse = await fetch(API_BASE_URL + "/api/session", { method: "POST" }); }
        catch { throw new Error("Nie można odnowić sesji StreamDraw. Sprawdź internet i spróbuj ponownie."); }
        const sessionData = await sessionResponse.json() as { sessionToken?: string; message?: string };
        if (!sessionResponse.ok || !sessionData.sessionToken) {
          throw new Error(sessionData.message ?? "Nie udało się utworzyć nowej sesji.");
        }
        localStorage.setItem("streamdraw_session", sessionData.sessionToken);
        setSessionToken(sessionData.sessionToken);
        return sessionData.sessionToken;
      })();
      response = await send(token);
      try { data = await response.json() as typeof data; }
      catch { throw new Error("Serwer zwrócił nieprawidłową odpowiedź. Spróbuj ponownie za chwilę."); }
    }

    if (!response.ok) {
      if (response.status === 401 || data.error === "UNAUTHORIZED" || data.error === "SESSION_EXPIRED") {
        localStorage.removeItem("streamdraw_session");
        setSessionToken("");
      }
      const friendlyErrors: Record<string, string> = {
        UNAUTHORIZED: "Nie udało się uwierzytelnić sesji. Spróbuj ponownie.",
        SESSION_EXPIRED: "Nowa sesja również wygasła. Spróbuj ponownie.",
        LIVE_CHAT_ENDED: "Czat transmisji został zakończony lub wyłączony.",
        LIVE_CHAT_UNAVAILABLE: "Ta transmisja nie ma aktywnego czatu. Sprawdź, czy stream trwa i czy czat jest włączony.",
        VIDEO_NOT_FOUND: "Nie znaleziono filmu lub transmisji pod tym linkiem.",
        YOUTUBE_API_UNAVAILABLE: "YouTube odrzuciło zapytanie. Administrator musi sprawdzić klucz API lub limit.",
        YOUTUBE_RATE_LIMITED: "Za dużo zapytań do YouTube. Odczekaj chwilę przed kolejną próbą.",
        YOUTUBE_UNAVAILABLE: "YouTube chwilowo nie odpowiada. Spróbuj ponownie za moment.",
        CHAT_UNAVAILABLE_OR_QUOTA: "YouTube nie udostępnia teraz czatu albo został osiągnięty limit API.",
        NO_ELIGIBLE_ENTRIES: "Nie ma już dostępnych zakwalifikowanych uczestników.",
        GIVEAWAY_NOT_OPEN: "To losowanie nie jest już otwarte.",
      };
      throw new Error(data.message ?? friendlyErrors[data.error ?? ""] ?? data.error ?? "Wystąpił błąd API.");
    }
    return data;
  }

  async function loadHistory(force = false) {
    if (!sessionToken || (historyLoading && !force)) return;
    const requestId = ++historyRequestId.current;
    setHistoryLoading(true);
    try {
      const data = await authorizedFetch("/api/history", undefined, "GET") as { history?: typeof history };
      if (requestId !== historyRequestId.current) return;
      const loadedHistory = data.history ?? [];
      setHistory(loadedHistory);
      const activeStream = loadedHistory.find((stream) => !stream.disconnected_at && stream.youtube_video_id && stream.youtube_live_chat_id);
      if (activeStream) {
        if (!connectedStream) {
          setConnectedStream({
            videoId: activeStream.youtube_video_id!,
            liveChatId: activeStream.youtube_live_chat_id!,
            title: activeStream.video_title,
            channelTitle: activeStream.channel_title,
            streamSessionId: activeStream.id,
            status: "connected",
          });
          setStreamUrl("https://www.youtube.com/watch?v=" + activeStream.youtube_video_id);
          setNotice("Przywrócono ostatnią aktywną transmisję. Ponownie odbieramy czat.");
        }

        const activeGiveaway = activeStream.giveaways.find((giveaway) => giveaway.status === "open" || giveaway.status === "drawn");
        if (activeGiveaway) {
          const state = await authorizedFetch(
            "/api/giveaway/state?giveawaySessionId=" + encodeURIComponent(activeGiveaway.id),
            undefined,
            "GET",
          ) as {
            giveaway: { id: string; prize: string; keyword: string; animation: "wheel" | "case"; duration_seconds: number; no_repeat: boolean; status: string };
            entries: Array<{ channelId: string; displayName: string; message: string; eligible: boolean; firstSeenAt: string }>;
            winners: Array<{ displayName: string; drawOrder: number; drawnAt: string }>;
          };
          setGiveawaySessionId(state.giveaway.id);
          setPrize(state.giveaway.prize);
          setKeyword(state.giveaway.keyword);
          setAnimation(state.giveaway.animation);
          setDuration(String(state.giveaway.duration_seconds));
          setNoRepeat(state.giveaway.no_repeat);
          setParticipants(state.entries.map((entry, index) => ({
            name: entry.displayName,
            message: entry.message,
            time: new Date(entry.firstSeenAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            eligible: entry.eligible,
            color: ["violet", "blue", "orange", "pink", "green", "cyan", "yellow", "red", "indigo"][index % 9],
            authorChannelId: entry.channelId,
          })));
          const restoredWinners = state.winners.map((item) => ({
            display_name: item.displayName,
            draw_order: item.drawOrder,
          }));
          setCurrentWinners(restoredWinners);
          setWinner(restoredWinners.at(-1) ?? null);
          setNotice("Przywrócono transmisję, uczestników i ustawienia losowania.");
        } else {
          setGiveawaySessionId("");
          setParticipants([]);
          setCurrentWinners([]);
          setWinner(null);
        }
      }
      setHistoryLoaded(true);
    } catch (error) {
      if (requestId === historyRequestId.current) {
        setNotice(error instanceof Error ? error.message : "Nie udało się pobrać historii.");
      }
    } finally {
      if (requestId === historyRequestId.current) setHistoryLoading(false);
    }
  }

  useEffect(() => { void loadHistory(); }, [sessionToken]);

  useEffect(() => {
    if (!autoScroll || !chatContainerRef.current) return;
    chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
  }, [chat, autoScroll]);

  useEffect(() => {
    const handleSearchShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        participantSearchRef.current?.focus();
      }
      if (event.key === "Escape" && document.activeElement !== participantSearchRef.current) {
        setQuery("");
        setFilter("all");
      }
    };
    window.addEventListener("keydown", handleSearchShortcut);
    return () => window.removeEventListener("keydown", handleSearchShortcut);
  }, []);

  useEffect(() => {
    if (giveawaySessionId || winner) return;
    const normalizedKeyword = keyword.trim().toLocaleLowerCase();
    setParticipants((previous) => {
      let changed = false;
      const next = previous.map((person) => {
        const eligible = person.message.trim().toLocaleLowerCase() === normalizedKeyword;
        if (eligible === person.eligible) return person;
        changed = true;
        return { ...person, eligible };
      });
      return changed ? next : previous;
    });
  }, [keyword, giveawaySessionId, winner]);

  const filteredParticipants = useMemo(() => participants.filter((person) => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const matchesQuery = !normalizedQuery || person.name.toLocaleLowerCase().includes(normalizedQuery) || person.message.toLocaleLowerCase().includes(normalizedQuery);
    const matchesFilter = filter === "all" || (filter === "eligible" ? person.eligible : !person.eligible);
    return matchesQuery && matchesFilter;
  }), [participants, query, filter]);

  async function copyRecoveryKey() {
    const token = sessionToken || localStorage.getItem("streamdraw_session") || "";
    if (!token) {
      setNotice("Nie ma aktywnej sesji do zabezpieczenia.");
      return;
    }
    try {
      await navigator.clipboard.writeText(token);
      setNotice("Skopiowano klucz odzyskiwania. Przechowuj go jak hasło — daje dostęp do Twojej historii losowań.");
    } catch {
      window.prompt("Skopiuj klucz odzyskiwania i przechowuj go w bezpiecznym miejscu:", token);
      setNotice("Klucz odzyskiwania wyświetlono. Nie udostępniaj go innym osobom.");
    }
  }

  async function restorePrivateSession() {
    const candidate = window.prompt("Wklej klucz odzyskiwania poprzedniej sesji StreamDraw:");
    if (candidate === null) return;
    const token = candidate.trim();
    if (!/^[a-f0-9]{64}$/.test(token)) {
      setNotice("Klucz ma nieprawidłowy format. Sprawdź, czy skopiowano cały klucz.");
      return;
    }
    setDisconnecting(true);
    try {
      let response: Response;
      try {
        response = await fetch(API_BASE_URL + "/api/history", {
          method: "GET",
          headers: { Authorization: "Bearer " + token },
        });
      } catch {
        throw new Error("Nie można połączyć się z serwerem. Sprawdź internet i spróbuj ponownie.");
      }
      if (response.status === 401) throw new Error("Ten klucz jest nieprawidłowy, wygasł lub został unieważniony.");
      if (!response.ok) throw new Error("Nie udało się zweryfikować klucza. Spróbuj ponownie później.");
      const data = await response.json() as { streams?: unknown[] };
      localStorage.setItem("streamdraw_session", token);
      setSessionToken(token);
      setHistory(Array.isArray(data.streams) ? data.streams as typeof history : []);
      setHistoryDetails({});
      setHistoryLoaded(true);
      setConnectedStream(null);
      setParticipants([]);
      setChat([]);
      setGiveawaySessionId("");
      setWinner(null);
      setCurrentWinners([]);
      setOverlayUrl("");
      setNotice("Przywrócono prywatną sesję i historię losowań. Połącz ponownie transmisję, aby wznowić odbieranie czatu.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Nie udało się przywrócić sesji.");
    } finally {
      setDisconnecting(false);
    }
  }

  async function endPrivateSession() {
    if (!sessionToken || disconnecting) return;
    if (!window.confirm("Zakończyć tę prywatną sesję na tym urządzeniu? Historia losowań pozostanie zapisana, ale aktywna transmisja zostanie rozłączona.")) return;
    setDisconnecting(true);
    try {
      await authorizedFetch("/api/session/revoke", {});
      localStorage.removeItem("streamdraw_session");
      setSessionToken("");
      setConnectedStream(null);
      setGiveawaySessionId("");
      setParticipants([]);
      setChat([]);
      setWinner(null);
      setCurrentWinners([]);
      setOverlayUrl("");
      setHistory([]);
      setHistoryDetails({});
      setHistoryLoaded(false);
      setNotice("Sesja została zakończona. Historia losowań pozostała zapisana na serwerze.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Nie udało się zakończyć sesji.");
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleConnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (connectionLock.current || connecting) return;
    connectionLock.current = true;
    setNotice("");
    setConnecting(true);

    try {
      await ensureSession();
      const result = await authorizedFetch("/api/youtube/resolve", { url: streamUrl.trim() }) as ConnectedStream & { error?: string; message?: string };

      const saved = await authorizedFetch("/api/stream/connect", {
        videoId: result.videoId, liveChatId: result.liveChatId,
        title: result.title, channelTitle: result.channelTitle,
      }) as { streamSessionId: string };
      let disconnectWarning = "";
      if (connectedStream) {
        try {
          await authorizedFetch("/api/stream/disconnect", { streamSessionId: connectedStream.streamSessionId });
        } catch {
          disconnectWarning = "Nowa transmisja działa, ale poprzednia sesja nie została oznaczona jako rozłączona.";
        }
      }
      setParticipants([]);
      setChat([]);
      seenChatMessageIds.current.clear();
      setGiveawaySessionId("");
      setWinner(null);
      setCurrentWinners([]);
      setOverlayUrl("");
      setConnectedStream({ ...result, streamSessionId: saved.streamSessionId });
      setNotice(disconnectWarning || "Połączono z transmisją. Czat i uczestnicy będą zapisywani automatycznie.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Nie można połączyć się z API StreamDraw. Sprawdź adres backendu i spróbuj ponownie.");
    } finally {
      connectionLock.current = false;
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
    let activeController: AbortController | null = null;
    let visibilityAbortController: AbortController | null = null;
    const isDocumentHidden = () => document.visibilityState === "hidden";
    let pageToken: string | null = null;
    let retryAttempt = 0;
    let pageTokenResetUsed = false;
    setChatPolling(true);

    const poll = async () => {
      if (stopped) return;
      // Do not spend YouTube API quota while the dashboard is in a background tab.
      if (isDocumentHidden()) {
        setChatPolling(false);
        timer = setTimeout(poll, 5000);
        return;
      }
      const controller = new AbortController();
      activeController = controller;
      const requestTimeout = setTimeout(() => controller.abort(), 25000);
      try {
        const result = await authorizedFetch("/api/youtube/chat", { liveChatId: connectedStream.liveChatId, pageToken }, "POST", controller.signal) as {
          messages?: Array<{ id: string; authorChannelId: string; authorName: string; text: string; publishedAt: string }>;
          nextPageToken?: string | null;
          pollingIntervalMillis?: number;
          message?: string;
        };

        clearTimeout(requestTimeout);
        if (stopped) return;
        setChatPolling(true);
        pageToken = result.nextPageToken ?? pageToken;
        const incoming = result.messages ?? [];
        const colors = ["violet", "blue", "orange", "pink", "green", "cyan", "yellow", "red", "indigo"];
        const timestamp = (value: string) => {
          const date = new Date(value);
          return Number.isNaN(date.getTime()) ? "--:--" : date.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
        };

        const freshMessages = incoming.filter((item) => {
          if (!item.id || seenChatMessageIds.current.has(item.id)) return false;
          seenChatMessageIds.current.add(item.id);
          return true;
        });

        // Keep a bounded deduplication window so reconnects/retries do not
        // duplicate chat entries or trigger redundant participant syncs.
        while (seenChatMessageIds.current.size > 5000) {
          const oldest = seenChatMessageIds.current.values().next().value;
          if (!oldest) break;
          seenChatMessageIds.current.delete(oldest);
        }

        if (freshMessages.length) {
          setChat((previous) => {
            const fresh = freshMessages.map((item, index) => ({
              id: item.id,
              name: item.authorName,
              message: item.text,
              time: timestamp(item.publishedAt),
              color: colors[(previous.length + index) % colors.length],
            }));
            return [...previous, ...fresh].slice(-250);
          });

          setParticipants((previous) => {
            if (winner) return previous;
            const byChannel = new Map(previous.map((person) => [person.authorChannelId, person]));
            for (const [index, item] of freshMessages.entries()) {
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

        retryAttempt = 0;
        pageTokenResetUsed = false;
        const delay = Math.min(Math.max(result.pollingIntervalMillis ?? 5000, 1000), 30000);
        timer = setTimeout(poll, delay);
      } catch (error) {
        clearTimeout(requestTimeout);
        if (stopped) return;
        if (controller === visibilityAbortController) {
          visibilityAbortController = null;
          if (isDocumentHidden()) timer = setTimeout(poll, 5000);
          return;
        }
        if (isDocumentHidden()) {
          setChatPolling(false);
          timer = setTimeout(poll, 5000);
          return;
        }
        const message = controller.signal.aborted
          ? "Przekroczono czas oczekiwania na odpowiedź czatu YouTube."
          : error instanceof Error ? error.message : "Nieznany błąd odczytu czatu.";
        setChatPolling(false);
        const sessionExpired = message.includes("Sesja wygasła") || message.includes("uwierzytelnić sesji");
        if (sessionExpired) {
          setNotice("Sesja wygasła. Połącz transmisję ponownie, aby utworzyć nową sesję.");
          setChatPolling(false);
          setConnectedStream(null);
          return;
        }

        // A 410 means YouTube has ended or disabled this live chat; retrying
        // the same chat ID forever cannot recover it.
        if (message.includes("został zakończony lub wyłączony")) {
          setNotice("Czat transmisji zakończył się lub został wyłączony. Połącz nową transmisję, aby wznowić odczyt.");
          setChatPolling(false);
          setConnectedStream(null);
          return;
        }

        // Page tokens can expire while a stream is running. Drop the cursor
        // once and resume from the newest available page; message IDs are
        // deduplicated separately, so this does not duplicate participants.
        if (message.toLowerCase().includes("token stronicowania") && !pageTokenResetUsed) {
          pageToken = null;
          pageTokenResetUsed = true;
          setNotice("Odświeżam pozycję czatu YouTube i wznawiam odczyt…");
          timer = setTimeout(poll, 1200);
          return;
        }

        const delay = Math.min(5000 * (2 ** retryAttempt), 30000);
        retryAttempt = Math.min(retryAttempt + 1, 4);
        setNotice(`Odczyt czatu chwilowo niedostępny. Ponowię próbę za ${Math.round(delay / 1000)} s.`);
        timer = setTimeout(poll, delay);
      }
    };

    const handleVisibilityChange = () => {
      if (isDocumentHidden()) {
        if (timer) clearTimeout(timer);
        if (activeController) {
          visibilityAbortController = activeController;
          activeController.abort();
        }
        setChatPolling(false);
      } else {
        if (timer) clearTimeout(timer);
        void poll();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    void poll();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (timer) clearTimeout(timer);
      activeController?.abort();
    };
  }, [connectedStream, keyword, winner]);

  async function syncGiveawayEntries(activeId: string, source: Participant[] = participants) {
    // Serialize writes and invalidate stale work when the participant list is cleared.
    const generation = participantSyncGeneration.current;
    const task = participantSyncQueue.current.then(async () => {
      if (generation !== participantSyncGeneration.current || clearingGiveawayId.current === activeId) return;
      if (syncedGiveawayId.current !== activeId) {
        syncedGiveawayId.current = activeId;
        syncedParticipants.current.clear();
      }
      const entries = source.filter((person) => person.authorChannelId).map((person) => ({
        channelId: person.authorChannelId!,
        displayName: person.name,
        message: person.message,
        eligible: person.eligible,
      }));
      for (let index = 0; index < entries.length; index += 200) {
        if (generation !== participantSyncGeneration.current || clearingGiveawayId.current === activeId) return;
        const batch = entries.slice(index, index + 200);
        await authorizedFetch("/api/giveaway/entries", { giveawaySessionId: activeId, entries: batch });
        if (generation !== participantSyncGeneration.current || clearingGiveawayId.current === activeId) return;
        for (const entry of batch) {
          syncedParticipants.current.set(entry.channelId, JSON.stringify([entry.displayName, entry.message, entry.eligible]));
        }
      }
    });
    participantSyncQueue.current = task.catch(() => undefined);
    await task;
  }

  useEffect(() => {
    if (!giveawaySessionId || !sessionToken || !participants.length || winner || clearingGiveawayId.current === giveawaySessionId) return;
    if (syncedGiveawayId.current !== giveawaySessionId) {
      syncedGiveawayId.current = giveawaySessionId;
      syncedParticipants.current.clear();
    }
    const timer = window.setTimeout(() => {
      void (async () => {
        const changed = participants.filter((person) => {
          if (!person.authorChannelId) return false;
          return syncedParticipants.current.get(person.authorChannelId) !== JSON.stringify([person.name, person.message, person.eligible]);
        });
        if (!changed.length) return;
        try { await syncGiveawayEntries(giveawaySessionId, changed); }
        catch (error) { setNotice(error instanceof Error ? error.message : "Nie udało się zapisać uczestników."); }
      })();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [participants, giveawaySessionId, sessionToken, winner]);

  async function drawWinner() {
    // A ref locks synchronously, before React has time to rerender and disable the button.
    if (!connectedStream || drawing || drawingLock.current) return;
    drawingLock.current = true;
    setDrawing(true);
    setNotice("");
    try {
      let activeId = giveawaySessionId;
      if (!activeId) {
        const created = await authorizedFetch("/api/giveaway/create", {
          streamSessionId: connectedStream.streamSessionId, prize: prize.trim(), keyword: keyword.trim(), animation,
          durationSeconds: Number(duration), noRepeat,
        }) as { giveawaySessionId: string };
        activeId = created.giveawaySessionId;
        setGiveawaySessionId(activeId);
      }
      if (!winner) await syncGiveawayEntries(activeId);
      const [result] = await Promise.all([
        authorizedFetch("/api/giveaway/draw", { giveawaySessionId: activeId }) as Promise<{
          winner: { display_name: string; draw_order: number };
        }>,
        new Promise((resolve) => window.setTimeout(resolve, Number(duration) * 1000)),
      ]);
      setWinner(result.winner);
      setCurrentWinners((previous) => [...previous, result.winner]);
      setNotice(`Zwycięzca #${result.winner.draw_order}: ${result.winner.display_name}`);
      await loadHistory(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Losowanie nie powiodło się.");
    } finally {
      drawingLock.current = false;
      setDrawing(false);
    }
  }

  async function createOverlayLink() {
    if (!giveawaySessionId || creatingOverlay) return;
    setCreatingOverlay(true);
    try {
      const result = await authorizedFetch("/api/overlay/create", { giveawaySessionId }) as { token: string };
      const link = window.location.origin + "/overlay?token=" + encodeURIComponent(result.token);
      setOverlayUrl(link);
      setNotice("Link OBS utworzony. Traktuj go jak prywatny klucz dostępu.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Nie udało się utworzyć linku OBS."); }
    finally { setCreatingOverlay(false); }
  }

  async function revokeOverlayLink() {
    if (!giveawaySessionId || !overlayUrl || revokingOverlay) return;
    setRevokingOverlay(true);
    try {
      await authorizedFetch("/api/overlay/revoke", { giveawaySessionId });
      setOverlayUrl("");
      setNotice("Link OBS został unieważniony. Stary adres nie będzie już działał.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Nie udało się unieważnić linku OBS.");
    } finally { setRevokingOverlay(false); }
  }

  async function disconnectStream() {
    if (!connectedStream || disconnectLock.current) return;
    disconnectLock.current = true;
    setDisconnecting(true);
    try {
      await authorizedFetch("/api/stream/disconnect", { streamSessionId: connectedStream.streamSessionId });
      setConnectedStream(null);
      setChat([]);
      setChatPolling(false);
      setNotice("Transmisja została rozłączona i zapisano to w historii.");
      await loadHistory(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Nie udało się rozłączyć transmisji.");
    } finally {
      disconnectLock.current = false;
      setDisconnecting(false);
    }
  }
  async function copyOverlayLink() {
    if (!overlayUrl || copyingOverlay) return;
    setCopyingOverlay(true);
    try {
      await navigator.clipboard.writeText(overlayUrl);
      setNotice("Skopiowano link nakładki OBS.");
    } catch {
      setNotice("Nie udało się skopiować linku. Zaznacz i skopiuj adres ręcznie.");
    } finally { setCopyingOverlay(false); }
  }

  function toggleParticipantEligibility(channelId?: string, name?: string) {
    if (winner) return;
    setParticipants((previous) => previous.map((person) => {
      const matches = channelId ? person.authorChannelId === channelId : person.name === name;
      return matches ? { ...person, eligible: !person.eligible } : person;
    }));
  }

  async function copyEligibleParticipants() {
    const names = participants.filter((person) => person.eligible).map((person) => person.name);
    if (!names.length) {
      setNotice("Nie ma zakwalifikowanych uczestników do skopiowania.");
      return;
    }
    try {
      await navigator.clipboard.writeText(names.join("\n"));
      setNotice(`Skopiowano ${names.length} zakwalifikowanych uczestników.`);
    } catch {
      setNotice("Nie udało się skopiować listy. Sprawdź uprawnienia schowka przeglądarki.");
    }
  }

  async function copyJoinKeyword() {
    const value = keyword.trim();
    if (!value) {
      setNotice("Najpierw wpisz słowo kluczowe.");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setNotice("Skopiowano słowo kluczowe dla widzów.");
    } catch {
      setNotice("Nie udało się skopiować słowa kluczowego. Sprawdź uprawnienia schowka.");
    }
  }

  function exportParticipantsCsv() {
    if (!participants.length) {
      setNotice("Nie ma uczestników do wyeksportowania.");
      return;
    }
    const rows = [
      ["Nazwa", "Wiadomość", "Zakwalifikowany", "Godzina"],
      ...participants.map((person) => [person.name, person.message, person.eligible ? "Tak" : "Nie", person.time]),
    ];
    const csv = "\uFEFF" + rows.map((row) => row.map(escapeCsvCell).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "streamdraw-uczestnicy.csv";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice("Wyeksportowano aktualną listę uczestników do CSV.");
  }

  async function clearParticipants() {
    const activeId = giveawaySessionId;
    if (activeId) {
      // Block new syncs immediately, invalidate queued snapshots, then clear after
      // any request already in flight has settled.
      clearingGiveawayId.current = activeId;
      participantSyncGeneration.current += 1;
      const task = participantSyncQueue.current.then(async () => {
        await authorizedFetch("/api/giveaway/entries/clear", { giveawaySessionId: activeId });
      });
      participantSyncQueue.current = task.catch(() => undefined);
      try {
        await task;
      } catch (error) {
        participantSyncGeneration.current += 1;
        clearingGiveawayId.current = "";
        syncedParticipants.current.clear();
        setParticipants((current) => [...current]);
        setNotice(error instanceof Error ? error.message : "Nie udało się wyczyścić zapisanych uczestników.");
        return;
      }
      // Invalidate syncs that were queued while the clear request was running.
      participantSyncGeneration.current += 1;
      clearingGiveawayId.current = "";
      syncedGiveawayId.current = activeId;
      syncedParticipants.current.clear();
    }
    setParticipants([]);
    setWinner(null);
    setCurrentWinners([]);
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
          <div><strong>Panel streamera</strong><small>Sesja prywatna</small></div>
          <ChevronDown size={14} />
        </div>
        <div className="sidebar-label">MENU GŁÓWNE</div>
        <nav className="side-nav">
          <a className="active" href="#panel"><Activity size={17} /> Panel losowania</a>
          <a href="#uczestnicy"><Users size={17} /> Uczestnicy <span className="nav-count">{eligibleCount}</span></a>
          <a href="#czat"><MessageCircle size={17} /> Czat na żywo</a>
          <a href="#historia" onClick={(event) => { event.preventDefault(); void loadHistory(); document.getElementById("historia")?.scrollIntoView({ behavior: "smooth" }); }}><History size={17} /> Historia losowań</a>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-security"><ShieldCheck size={17} /><div><strong>Bezpieczna sesja</strong><small>Dane prywatne</small></div></div>
          {sessionToken ? (
            <>
              <button className="sidebar-recovery" type="button" onClick={() => void copyRecoveryKey()} disabled={disconnecting}><KeyRound size={14} /> Kopiuj klucz odzyskiwania</button>
              <button className="sidebar-logout" type="button" onClick={() => void endPrivateSession()} disabled={disconnecting}><LogOut size={14} /> {disconnecting ? "Przetwarzanie..." : "Zakończ sesję"}</button>
            </>
          ) : (
            <button className="sidebar-recovery" type="button" onClick={() => void restorePrivateSession()} disabled={disconnecting}><LogIn size={14} /> {disconnecting ? "Przywracanie..." : "Przywróć sesję"}</button>
          )}
          <a className="sidebar-github" href="https://github.com/p1kaczowyyy-alt/StreamDraw" target="_blank" rel="noreferrer">Otwórz GitHub <ArrowUpRight size={14} /></a>
          <div className="sidebar-version">STREAMDRAW <span>v0.1.0</span></div>
        </div>
      </aside>

      <section className="dashboard-main" id="panel">
        <header className="dashboard-header">
          <div className="breadcrumbs"><span>Workspace</span><span>/</span><strong>Panel losowania</strong></div>
          <div className="header-actions">
            <span className="demo-pill"><i /> {connectedStream ? (chatPolling ? "CZAT AKTYWNY" : "POŁĄCZONO") : "GOTOWY"}</span>
            <button className="icon-button" aria-label="Pomoc" onClick={() => setNotice("Wklej link do trwającej transmisji YouTube z włączonym czatem. StreamDraw automatycznie pobierze wiadomości.")}><CircleHelp size={17} /></button>
            <div className="profile-chip"><span className="profile-avatar">P</span><span>Streamer</span><ChevronDown size={13} /></div>
          </div>
        </header>

        <div className="dashboard-content">
          <div className="page-heading">
            <div><div className="eyebrow dashboard-eyebrow"><span className="live-dot" /> TWOJE LOSOWANIE</div><h1>Panel losowania</h1><p>Zarządzaj uczestnikami i przygotuj losowanie dla swojej społeczności.</p></div>
            <button className="secondary-button" onClick={() => setNotice("Skróty: Ctrl + K — wyszukiwanie uczestników, Esc — wyczyszczenie wyszukiwania.")}><CircleHelp size={16} /> Skróty klawiszowe</button>
          </div>

          {notice && <div className="notice-banner" role="status" aria-live="polite"><ShieldCheck size={16} /><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Zamknij komunikat">×</button></div>}

          <form className="connect-card" onSubmit={handleConnect}>
            <div className="connect-icon"><Youtube size={21} /></div>
            <div className="connect-copy"><strong>Transmisja YouTube</strong><span>{connectedStream ? "Transmisja zweryfikowana — odbieranie wiadomości z czatu." : "Wklej link do trwającej transmisji z włączonym czatem."}</span></div>
            <input aria-label="Link do transmisji" type="url" value={streamUrl} onChange={(event) => setStreamUrl(event.target.value)} placeholder="https://youtube.com/watch?v=..." maxLength={2048} required />
            <button type="submit" className="connect-button" disabled={connecting}>{connecting ? "Sprawdzanie..." : "Sprawdź transmisję"} <ArrowUpRight size={15} /></button>
          </form>

          <div className="stats-row">
            <div className="stat-card"><div className="stat-icon purple"><Users size={17} /></div><div><span>UCZESTNICY</span><strong>{eligibleCount}</strong><small>spełnia warunki</small></div><div className="stat-trend"><Activity size={14} /> LIVE</div></div>
            <div className="stat-card"><div className="stat-icon blue"><MessageCircle size={17} /></div><div><span>WIADOMOŚCI</span><strong>{chat.length}</strong><small>odebrane na czacie</small></div></div>
            <div className="stat-card"><div className="stat-icon gold"><Trophy size={17} /></div><div><span>ZWYCIĘZCY</span><strong>{winnerCount}</strong><small>zapisani w historii</small></div></div>
            <div className="stat-card"><div className="stat-icon green"><Clock3 size={17} /></div><div><span>LOSOWANIA</span><strong>{history.reduce((total, stream) => total + stream.giveaways.length, 0)}</strong><small>zapisane w historii</small></div></div>
          </div>

          <div className="dashboard-grid">
            <section className="panel-card participants-panel" id="uczestnicy">
              <div className="panel-heading"><div><h2><Users size={17} /> Uczestnicy</h2><p>Osoby, które napisały na czacie</p></div><button className="more-button" aria-label="Więcej opcji" onClick={() => setNotice("Listę uczestników możesz wyczyścić przyciskiem w stopce tej sekcji.")}><MoreHorizontal size={19} /></button></div>
              <div className="participant-summary"><div><strong>{eligibleCount}</strong><span>zakwalifikowanych</span></div><div><strong>{participants.length - eligibleCount}</strong><span>pozostałych</span></div><div><strong>{participants.length}</strong><span>łącznie</span></div></div>
              <div className="search-box"><Search size={16} /><input ref={participantSearchRef} aria-label="Szukaj uczestników" placeholder="Szukaj użytkownika..." value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }} /><kbd>Ctrl K</kbd></div>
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
                  <button type="button" className="more-button" disabled={Boolean(winner)} title={winner ? "Lista jest zablokowana po pierwszym losowaniu" : person.eligible ? "Wyklucz z losowania" : "Przywróć do losowania"} aria-label={person.eligible ? "Wyklucz " + person.name : "Przywróć " + person.name} onClick={() => toggleParticipantEligibility(person.authorChannelId, person.name)}>{person.eligible ? <X size={15} /> : <Check size={15} />}</button>
                </div>)}
                {filteredParticipants.length === 0 && <div className="empty-state"><Users size={23} /><strong>{participants.length === 0 ? "Brak uczestników" : "Brak wyników"}</strong><span>{participants.length === 0 ? (connectedStream ? "Gdy ktoś wpisze słowo kluczowe na czacie, pojawi się tutaj." : "Połącz transmisję YouTube, aby zacząć zbierać uczestników.") : "Spróbuj zmienić wyszukiwanie lub filtr."}</span></div>}
              </div>
              <div className="panel-footer"><span>{connectedStream ? "Dane z czatu na żywo" : "Oczekiwanie na transmisję"} • {filteredParticipants.length} wyników</span><div><button onClick={() => void copyEligibleParticipants()} disabled={!eligibleCount}>Kopiuj zakwalifikowanych</button><button onClick={exportParticipantsCsv} disabled={!participants.length}>Eksport CSV</button><button onClick={clearParticipants} disabled={Boolean(winner)} title={winner ? "Nie można zmienić listy po rozpoczęciu losowania" : "Wyczyść uczestników"}>Wyczyść</button><button onClick={() => { setQuery(""); setFilter("all"); }}>Resetuj filtry</button></div></div>
            </section>

            <section className="panel-card giveaway-panel">
              <div className="panel-heading"><div><h2><Gift size={17} /> Konfiguracja losowania</h2><p>Ustaw zasady i przygotuj losowanie</p></div><span className="draft-tag">{winner ? "PO LOSOWANIU" : giveawaySessionId ? "AKTYWNE" : "SZKIC"}</span></div>
              <div className="form-section">
                <label htmlFor="prize">Nagroda <span>OPCJONALNIE</span></label>
                <div className="field-with-icon"><Gift size={16} /><input id="prize" disabled={Boolean(giveawaySessionId)} value={prize} onChange={(event) => setPrize(event.target.value)} maxLength={80} placeholder="Np. karta podarunkowa" /></div>
              </div>
              <div className="form-section">
                <label htmlFor="keyword">Słowo kluczowe <span>WYMAGANE</span></label>
                <div className="field-with-icon keyword-field"><Hash size={16} /><input id="keyword" type={showKeyword ? "text" : "password"} value={keyword} onChange={(event) => setKeyword(event.target.value)} disabled={Boolean(giveawaySessionId)} maxLength={24} placeholder="!join" /><button type="button" onClick={() => void copyJoinKeyword()} title="Skopiuj słowo kluczowe"><Copy size={13} /> Kopiuj</button><button type="button" onClick={() => setShowKeyword(!showKeyword)}>{showKeyword ? "Widoczne" : "Ukryte"}</button></div>
                <small className="field-hint">{giveawaySessionId ? "Słowo kluczowe jest zablokowane podczas aktywnego losowania." : keyword.trim() ? "Widzowie wpisują to słowo na czacie, aby dołączyć." : "Wpisz słowo kluczowe, aby można było rozpocząć losowanie."}</small>
              </div>
              <div className="form-section">
                <label>Animacja losowania</label>
                <div className="animation-options">
                  <button type="button" disabled={Boolean(giveawaySessionId)} className={animation === "wheel" ? "animation-option chosen" : "animation-option"} onClick={() => setAnimation("wheel")}><span className="animation-art wheel-art"><span /></span><span><strong>Koło fortuny</strong><small>Klasyczne losowanie</small></span>{animation === "wheel" && <Check size={15} />}</button>
                  <button type="button" disabled={Boolean(giveawaySessionId)} className={animation === "case" ? "animation-option chosen" : "animation-option"} onClick={() => setAnimation("case")}><span className="animation-art case-art"><Gift size={19} /></span><span><strong>Otwieranie skrzynki</strong><small>Efekt niespodzianki</small></span>{animation === "case" && <Check size={15} />}</button>
                </div>
              </div>
              <div className="form-two-cols">
                <div className="form-section"><label htmlFor="duration">Czas animacji</label><div className="select-wrap"><select id="duration" disabled={Boolean(giveawaySessionId)} value={duration} onChange={(event) => setDuration(event.target.value)}><option value="5">5 sekund</option><option value="8">8 sekund</option><option value="10">10 sekund</option><option value="15">15 sekund</option></select><ChevronDown size={14} /></div></div>
                <div className="form-section"><label>Ustawienia</label><button type="button" disabled={Boolean(giveawaySessionId)} className={noRepeat ? "toggle-setting enabled" : "toggle-setting"} onClick={() => setNoRepeat(!noRepeat)}><span className="toggle"><i /></span><span>Bez powtórzeń</span></button></div>
              </div>
              {giveawaySessionId && <small className="field-hint">Ustawienia tej rundy są zablokowane, aby wynik i zasady losowania pozostały spójne.</small>}\n              <div className="draw-preview">
                <div className="draw-preview-top"><span><WandSparkles size={15} /> Gotowe do losowania</span><span>{eligibleCount} osób</span></div>
                <div className={"draw-stage " + (drawing ? "is-rolling " + (animation === "wheel" ? "wheel-animation" : "case-animation") : "")}><div className="draw-orbit orbit-one" /><div className="draw-orbit orbit-two" /><div className="draw-emblem"><Sparkles size={27} /></div><div className="draw-stage-copy"><strong>{drawing ? "Losowanie w toku..." : prize || "Twoja nagroda"}</strong><span>{drawing ? "Trwa wybieranie zwycięzcy" : (animation === "wheel" ? "Koło fortuny" : "Otwieranie skrzynki") + " • " + duration + "s"}</span></div></div>
                <button className="draw-button" type="button" onClick={() => void drawWinner()} disabled={eligibleCount === 0 || !connectedStream || drawing || !keyword.trim()}><Sparkles size={17} /> {drawing ? "Losowanie..." : winner ? "Losuj kolejnego" : "Losuj zwycięzcę"} <ArrowRight size={16} /></button><button className="overlay-link-button" type="button" onClick={() => void createOverlayLink()} disabled={!giveawaySessionId || creatingOverlay}><MonitorPlay size={15} /> {creatingOverlay ? "Tworzenie linku..." : "Utwórz nakładkę OBS"}</button>{overlayUrl && <div className="overlay-url-box"><span>{overlayUrl}</span><button type="button" onClick={() => void copyOverlayLink()} disabled={copyingOverlay}>{copyingOverlay ? "Kopiowanie..." : <><Copy size={14} /> Kopiuj</>}</button><button type="button" onClick={() => void revokeOverlayLink()} disabled={revokingOverlay}>{revokingOverlay ? "Unieważnianie..." : "Unieważnij"}</button></div>}{currentWinners.length > 0 && <div className="current-winners"><div className="draw-security">Zwycięzcy tej rundy ({currentWinners.length}) <button type="button" onClick={() => void copyCurrentWinners()}><Copy size={13} /> Kopiuj listę</button></div>{currentWinners.map((item) => <div className="current-winner-row" key={item.draw_order}><span>#{item.draw_order}</span><strong>{item.display_name}</strong></div>)}</div>}
                <p className="draw-security"><ShieldCheck size={13} /> Losowanie wykonywane bezpiecznie na serwerze.</p>
              </div>
            </section>

            <section className="panel-card chat-panel" id="czat">
              <div className="panel-heading"><div><h2><MessageCircle size={17} /> Czat YouTube</h2><p>Wiadomości z transmisji YouTube</p></div><span className="chat-live"><i /> {connectedStream ? (chatPolling ? "LIVE CHAT" : "ŁĄCZENIE") : "OFFLINE"}</span></div>
              <div className="chat-stream-info"><span className="youtube-small"><Youtube size={17} /></span><div><strong>{connectedStream?.title ?? "Brak aktywnej transmisji"}</strong><small>{connectedStream ? connectedStream.channelTitle + " • transmisja zweryfikowana" : "Połącz transmisję, aby wyświetlić szczegóły"}</small></div><button aria-label="Otwórz transmisję" onClick={() => connectedStream ? window.open("https://www.youtube.com/watch?v=" + connectedStream.videoId, "_blank", "noopener,noreferrer") : setNotice("Najpierw połącz transmisję YouTube.")}><ArrowUpRight size={15} /></button></div>
              <div className="chat-messages" ref={chatContainerRef} role="log" aria-label="Wiadomości czatu YouTube" aria-live="polite" aria-relevant="additions">
                {chat.map((message, index) => <div className="chat-message" key={message.id ?? index}><span className={`avatar chat-avatar ${colorClass(message.color)}`}>{message.name.slice(0, 1).toUpperCase()}</span><div className="chat-message-content"><div><strong>{message.name}</strong><time>{message.time}</time></div><p className={message.message === "!join" ? "join-message" : ""}>{message.message}</p></div></div>)}
                {chat.length === 0 && <div className="empty-state"><MessageCircle size={23} /><strong>{connectedStream ? "Czekam na wiadomości" : "Czat jest offline"}</strong><span>{connectedStream ? "Nowe wiadomości z transmisji pojawią się tutaj." : "Połącz transmisję YouTube, aby wyświetlić czat."}</span></div>}
              </div>
              <div className="chat-controls"><label><input type="checkbox" checked={autoScroll} onChange={(event) => setAutoScroll(event.target.checked)} /> Automatyczne przewijanie</label><button onClick={() => void disconnectStream()} disabled={!connectedStream || disconnecting}><X size={13} /> {disconnecting ? "Rozłączanie..." : "Rozłącz"}</button></div>
            </section>
          </div>

          <section className="panel-card" id="historia" style={{ marginTop: 20 }}>
            <div className="panel-heading"><div><h2><History size={17} /> Historia losowań</h2><p>Zapisane transmisje i losowania</p></div><button className="more-button" onClick={() => void loadHistory()} aria-label="Odśwież historię" disabled={historyLoading}><Activity size={17} /></button></div>
            {history.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 10, padding: "0 0 14px" }}>
              <div style={{ position: "relative", flex: "1 1 220px" }}><Search size={15} style={{ position: "absolute", left: 11, top: 12, opacity: .55 }} /><input aria-label="Szukaj w historii" value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} placeholder="Szukaj transmisji, nagrody lub zwycięzcy..." style={{ width: "100%", paddingLeft: 34 }} /></div>
              <select aria-label="Filtruj status losowania" value={historyStatusFilter} onChange={(event) => setHistoryStatusFilter(event.target.value as "all" | "open" | "drawn")} style={{ minWidth: 140 }}><option value="all">Wszystkie statusy</option><option value="drawn">Zakończone</option><option value="open">Otwarte</option></select>
            </div>}
            {historyLoading && history.length === 0 ? <div className="empty-state"><Activity size={23} /><strong>Ładowanie historii...</strong><span>Pobieram zapisane losowania.</span></div> : history.length === 0 ? <div className="empty-state"><History size={23} /><strong>{historyLoaded ? "Brak historii" : "Historia jeszcze nie została pobrana"}</strong><span>{historyLoaded ? "Po pierwszym losowaniu pojawi się ono tutaj." : "Kliknij odśwież, aby pobrać zapisane losowania."}</span></div> : visibleHistory.length === 0 ? <div className="empty-state"><Search size={22} /><strong>Brak pasujących wyników</strong><span>Zmień wyszukiwaną frazę lub filtr statusu.</span></div> : visibleHistory.map((stream) => <div key={stream.id}>
              <div className="participant-row"><span className="avatar avatar-violet"><Youtube size={16} /></span><div className="participant-info"><strong>{stream.video_title}</strong><span>{stream.channel_title} • {stream.giveaways.length} losowań</span></div>{stream.youtube_video_id && <a className="more-button" href={"https://www.youtube.com/watch?v=" + encodeURIComponent(stream.youtube_video_id)} target="_blank" rel="noreferrer" aria-label="Otwórz transmisję na YouTube"><ArrowUpRight size={16} /></a>}<span className="participant-time">{stream.connected_at ? new Date(stream.connected_at).toLocaleDateString("pl-PL") : "—"}</span></div>
              {stream.giveaways.map((giveaway) => <div key={giveaway.id}>
                <div className="participant-row"><span className="avatar avatar-gold"><Trophy size={15} /></span><div className="participant-info"><strong>{giveaway.prize || "Losowanie bez nazwy nagrody"}</strong><span>{giveaway.winners?.length ? giveaway.winners.map((item) => item.display_name).join(", ") : "Brak wylosowanych zwycięzców"} • {giveaway.status === "drawn" ? "zakończone" : giveaway.status === "open" ? "otwarte" : "zakończone"}</span></div><span className="participant-time">{new Date(giveaway.created_at).toLocaleDateString("pl-PL")}</span><button className="more-button" onClick={() => void toggleHistoryDetails(giveaway.id)} aria-label={expandedHistoryId === giveaway.id ? "Ukryj szczegóły" : "Pokaż szczegóły"}>{expandedHistoryId === giveaway.id ? <ChevronDown size={17} /> : <ArrowRight size={17} />}</button></div>
                {expandedHistoryId === giveaway.id && <div style={{ margin: "0 0 12px 48px", padding: 14, borderRadius: 12, background: "rgba(120, 100, 180, 0.08)", border: "1px solid rgba(140, 120, 190, 0.18)" }}>
                  {historyDetailLoading === giveaway.id ? <span>Pobieranie szczegółów...</span> : historyDetails[giveaway.id] ? <div>
                    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 10, alignItems: "center", marginBottom: 12 }}><strong>Szczegóły losowania</strong><button className="secondary-button" onClick={() => exportHistoryCsv(giveaway.id)}><Copy size={14} /> Eksportuj CSV</button></div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginBottom: 14, fontSize: 13, opacity: .8 }}><span>Hasło: <strong>{historyDetails[giveaway.id].giveaway.keyword}</strong></span><span>Animacja: <strong>{historyDetails[giveaway.id].giveaway.animation === "wheel" ? "Koło" : "Skrzynka"}</strong></span><span>Czas: <strong>{historyDetails[giveaway.id].giveaway.duration_seconds}s</strong></span><span>Ponowne wygrane: <strong>{historyDetails[giveaway.id].giveaway.no_repeat ? "Wyłączone" : "Dozwolone"}</strong></span><span>Uczestnicy: <strong>{historyDetails[giveaway.id].entries.length}</strong></span><span>Zwycięzcy: <strong>{historyDetails[giveaway.id].winners.length}</strong></span></div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 8 }}><strong>Zwycięzcy</strong><button className="secondary-button" onClick={() => void copyHistoryWinners(giveaway.id)} disabled={!historyDetails[giveaway.id].winners.length}><Copy size={14} /> Kopiuj listę</button></div>
                    {historyDetails[giveaway.id].winners.length ? historyDetails[giveaway.id].winners.map((item) => <div key={item.drawOrder} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "6px 0" }}><span>#{item.drawOrder} {item.displayName}</span><span>{new Date(item.drawnAt).toLocaleString("pl-PL")}</span></div>) : <p style={{ opacity: .7 }}>Brak zwycięzców.</p>}
                    <strong style={{ display: "block", margin: "12px 0 8px" }}>Uczestnicy</strong>
                    <div style={{ maxHeight: 220, overflowY: "auto" }}>{historyDetails[giveaway.id].entries.map((entry, index) => <div key={entry.channelId || index} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "5px 0", borderBottom: "1px solid rgba(140,120,190,.12)" }}><span>{entry.displayName}<small style={{ display: "block", opacity: .65 }}>{entry.message}</small></span><span style={{ whiteSpace: "nowrap", opacity: .7 }}>{entry.eligible ? "Zakwalifikowany" : "Poza losowaniem"}</span></div>)}</div>
                  </div> : <span>Nie udało się wczytać szczegółów. Zamknij i otwórz ponownie.</span>}
                </div>}
              </div>)}
            </div>)}
          </section>

          <footer className="dashboard-footer"><span><ShieldCheck size={14} /> Twoje prywatne dane pozostają chronione</span><span><span className={"footer-dot " + (connectedStream && chatPolling ? "" : "footer-dot-idle")} /> {connectedStream ? (chatPolling ? "Czat YouTube aktywny" : "Łączenie z czatem") : "Oczekiwanie na transmisję"}</span><span>StreamDraw • 2026</span></footer>
        </div>
      </section>
    </main>
  );
}


function OverlayPage({ apiBaseUrl }: { apiBaseUrl: string }) {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [data, setData] = useState<{ giveaway: { prize: string; status: string; animation: string }; winners: Array<{ displayName: string; drawOrder: number }> } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!token) { setError("Brak tokenu nakładki."); return; }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let activeController: AbortController | null = null;
    let visibilityAbortController: AbortController | null = null;
    const isDocumentHidden = () => document.visibilityState === "hidden";
    const refresh = async () => {
      if (stopped) return;
      if (isDocumentHidden()) {
        timer = setTimeout(refresh, 5000);
        return;
      }
      const controller = new AbortController();
      activeController = controller;
      const timeout = setTimeout(() => controller.abort(), 10000);
      let retryDelay = 5000;
      let terminalError = false;
      try {
        const response = await fetch(apiBaseUrl + "/api/overlay?token=" + encodeURIComponent(token), { signal: controller.signal });
        clearTimeout(timeout);
        const result = await response.json() as typeof data & { error?: string };
        if (!response.ok) throw new Error(result.error ?? "Nie udało się pobrać danych.");
        if (!stopped) { setData(result); setError(""); }
      } catch (reason) {
        clearTimeout(timeout);
        if (stopped) return;
        if (controller === visibilityAbortController) {
          visibilityAbortController = null;
          if (isDocumentHidden()) timer = setTimeout(refresh, 5000);
          return;
        }
        if (isDocumentHidden()) {
          timer = setTimeout(refresh, 5000);
          return;
        }
        retryDelay = 15000;
        terminalError = reason instanceof Error && ["OVERLAY_EXPIRED", "INVALID_OVERLAY_TOKEN"].includes(reason.message);
        setError(controller.signal.aborted ? "Przekroczono czas oczekiwania na serwer." : reason instanceof Error ? reason.message : "Błąd nakładki.");
      }
      if (!stopped && !terminalError) timer = setTimeout(refresh, retryDelay);
    };
    const handleVisibilityChange = () => {
      if (isDocumentHidden()) {
        if (timer) clearTimeout(timer);
        if (activeController) {
          visibilityAbortController = activeController;
          activeController.abort();
        }
      } else {
        if (timer) clearTimeout(timer);
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    void refresh();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (timer) clearTimeout(timer);
      activeController?.abort();
    };
  }, [apiBaseUrl, token]);
  const winner = data?.winners?.[data.winners.length - 1];
  return <main className="obs-overlay"><div className="obs-overlay-card">
    <div className="obs-overlay-brand"><span className="brand-mark"><Sparkles size={16} /></span> stream<span>draw</span></div>
    <div className="obs-overlay-label"><Trophy size={15} /> {winner ? "ZWYCIĘZCA LOSOWANIA" : "LOSOWANIE NA ŻYWO"}</div>
    <h1>{winner?.displayName ?? (data?.giveaway.status === "open" ? "Losowanie trwa..." : "Oczekiwanie na wynik")}</h1>
    <p>{data?.giveaway.prize || "Nagroda"}</p>
    {data?.winners && data.winners.length > 1 && <div className="obs-overlay-winners" aria-label="Lista zwycięzców">{data.winners.map((item) => <div className="obs-overlay-winner" key={item.drawOrder}><span>#{item.drawOrder}</span><strong>{item.displayName}</strong></div>)}</div>}
    {data?.giveaway.status === "open" && !winner && <small>Losowanie trwa — wynik pojawi się automatycznie.</small>}
    {error && <small>{error === "OVERLAY_EXPIRED" ? "Link nakładki wygasł lub został unieważniony." : error === "INVALID_OVERLAY_TOKEN" ? "Nieprawidłowy link nakładki." : "Oczekiwanie na połączenie z serwerem..."}</small>}
    <div className="obs-overlay-footer"><span /> WYNIK AKTUALIZUJE SIĘ AUTOMATYCZNIE</div>
  </div></main>;
}

function App() {
  return window.location.pathname === "/overlay" ? <OverlayPage apiBaseUrl={API_BASE_URL} /> : <DashboardApp />;
}

export default App;
