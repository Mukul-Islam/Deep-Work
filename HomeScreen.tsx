/**
 * Deep Focus — Full App
 * React Native (Bare CLI)
 *
 * Dependencies (only these, no extras):
 *   npm install @react-native-async-storage/async-storage
 *   npm install react-native-tts
 *   npx pod-install   (iOS only)
 *
 * Everything else uses built-in React Native APIs only.
 * No react-native-modal, no react-native-chart-kit, no html-to-pdf needed.
 */

import React, {
  useState, useEffect, useRef, useCallback, useMemo,
} from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, StyleSheet,
  StatusBar, Vibration, Platform, Animated, TextInput,
  Share, AppState, AppStateStatus, SafeAreaView, Modal,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

// ── Uncomment after: npm install react-native-tts ─────────────────────────────
// import Tts from 'react-native-tts';
// Tts.setDefaultLanguage('en-US');
// Tts.setDefaultRate(0.48);
// Tts.setDefaultPitch(1.0);

// ─── Types ────────────────────────────────────────────────────────────────────

type Mode      = 'deep' | 'learn' | 'revise';
type Phase     = 'idle' | 'session' | 'break' | 'done';
type NavTab    = 'dashboard' | 'today' | 'history';
type Challenge = 21 | 30 | 45 | 60 | 90 | 180 | 365;

interface SessionRecord {
  sessionNum: number;
  mode: Mode;
  startTime: string;
  endTime: string;
  breakStartTime: string;
  breakEndTime: string;
  durationMins: number;
  breakMins: number;
  completed: boolean;
}

interface DayLog {
  date: string;
  totalWorkMins: number;
  sessionMins: number;
  breakMins: number;
  completedSessions: number;
  totalSessionsPlanned: number;
  deepSecs: number;
  learnSecs: number;
  reviseSecs: number;
  sessions: SessionRecord[];
  startedAt: string;
  endedAt: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const CHALLENGES: { label: string; days: Challenge }[] = [
  { label: '21 Days', days: 21 },
  { label: '30 Days', days: 30 },
  { label: '45 Days', days: 45 },
  { label: '60 Days', days: 60 },
  { label: '3 Months', days: 90 },
  { label: '6 Months', days: 180 },
  { label: '1 Year', days: 365 },
];

const TOTAL_PRESETS   = [60, 90, 120, 150, 180, 240];
const SESSION_PRESETS = [15, 25, 30, 45, 60, 90];
const BREAK_PRESETS   = [5, 10, 15, 20, 30];

const MODE_CFG: Record<Mode, { label: string; color: string; bg: string; emoji: string }> = {
  deep:   { label: 'Deep Work', color: '#3B8EF3', bg: 'rgba(59,142,243,0.15)',  emoji: '🎯' },
  learn:  { label: 'Learning',  color: '#34D399', bg: 'rgba(52,211,153,0.15)',  emoji: '📖' },
  revise: { label: 'Revision',  color: '#F59E0B', bg: 'rgba(245,158,11,0.15)', emoji: '🔁' },
};

const STORAGE_KEY   = 'deepfocus_v5_logs';
const CHALLENGE_KEY = 'deepfocus_v5_challenge';
const TIMER_KEY     = 'deepfocus_v5_timer';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const todayISO = () => new Date().toISOString().slice(0, 10);
const nowISO   = () => new Date().toISOString();
const pad      = (n: number) => String(n).padStart(2, '0');

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

const fmtMins = (m: number) => {
  const h = Math.floor(m / 60), r = m % 60;
  if (h > 0 && r > 0) return `${h}h ${r}m`;
  if (h > 0) return `${h}hr${h > 1 ? 's' : ''}`;
  return `${r}m`;
};

const fmtSecs = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h > 0) return `${h}h ${pad(m)}m ${pad(sec)}s`;
  if (m > 0) return `${m}m ${pad(sec)}s`;
  return `${sec}s`;
};

const fmtClock = (s: number) =>
  `${pad(Math.floor(Math.max(0, s) / 60))}:${pad(Math.max(0, s) % 60)}`;

const fmtTime12 = (iso: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  let h = d.getHours();
  const m = d.getMinutes();
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${pad(m)} ${ampm}`;
};

// ─── TTS wrapper ──────────────────────────────────────────────────────────────
// Replace body with Tts.speak() after installing react-native-tts
const speak = (text: string) => {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    window.speechSynthesis.speak(utterance);
  }

  console.log('[TTS]', text);
};

// ─── Preset Chip ─────────────────────────────────────────────────────────────

const Chip = ({
  label, active, color, onPress,
}: { label: string; active: boolean; color: string; onPress: () => void }) => (
  <TouchableOpacity
    onPress={onPress}
    style={[S.chip2, active && { borderColor: color, backgroundColor: `${color}22` }]}
    activeOpacity={0.7}
  >
    <Text style={[S.chip2Text, active && { color, fontWeight: '700' }]}>{label}</Text>
  </TouchableOpacity>
);

// ─── Simple Bar Chart (no library needed) ────────────────────────────────────

const MiniBarChart = ({ sessions }: { sessions: SessionRecord[] }) => {
  if (!sessions.length) return null;
  const maxVal = Math.max(...sessions.map(s => s.durationMins), 1);
  const BAR_MAX_H = 80;
  return (
    <View style={{ marginTop: 12 }}>
      <Text style={S.chartTitle}>Session Durations (mins)</Text>
      <View style={S.chartRow}>
        {sessions.map((s, i) => {
          const barH = Math.max(4, Math.round((s.durationMins / maxVal) * BAR_MAX_H));
          return (
            <View key={i} style={S.chartBarWrap}>
              <Text style={S.chartVal}>{s.durationMins}</Text>
              <View style={[S.chartBar, { height: barH, backgroundColor: MODE_CFG[s.mode].color }]} />
              <Text style={S.chartLabel}>S{s.sessionNum}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
};

// ─── Session Detail Card ──────────────────────────────────────────────────────

const SessionCard = ({ rec }: { rec: SessionRecord }) => {
  const cfg = MODE_CFG[rec.mode];
  return (
    <View style={S.sessionCard}>
      <View style={S.sessionCardHeader}>
        <View style={[S.sessionBadge, { backgroundColor: cfg.bg }]}>
          <Text style={[S.sessionBadgeText, { color: cfg.color }]}>
            {cfg.emoji}  Session {rec.sessionNum}
          </Text>
        </View>
        <View style={[S.statusBadge, S.statusDone]}>
          <Text style={S.statusText}>✓ Done</Text>
        </View>
      </View>

      <View style={S.sessionRow}>
        <View style={S.sessionMeta}>
          <Text style={S.metaKey}>Work Duration</Text>
          <Text style={S.metaVal2}>{rec.durationMins} min</Text>
        </View>
        <View style={S.sessionMeta}>
          <Text style={S.metaKey}>Break After</Text>
          <Text style={S.metaVal2}>
            {rec.breakMins > 0 ? `${rec.breakMins} min` : 'Last session'}
          </Text>
        </View>
      </View>

      <View style={S.sessionTimeRow}>
        <View style={S.timeBlock}>
          <Text style={S.timeLabel}>▶ Start</Text>
          <Text style={S.timeVal}>{fmtTime12(rec.startTime)}</Text>
        </View>
        <View style={[S.timeArrow, { backgroundColor: cfg.color + '33' }]}>
          <Text style={{ color: cfg.color, fontSize: 11, fontWeight: '600' }}>
            {rec.durationMins}m
          </Text>
        </View>
        <View style={S.timeBlock}>
          <Text style={S.timeLabel}>⏹ End</Text>
          <Text style={S.timeVal}>{fmtTime12(rec.endTime)}</Text>
        </View>
        {rec.breakMins > 0 && (
          <>
            <View style={[S.timeArrow, { backgroundColor: '#F59E0B33' }]}>
              <Text style={{ color: '#F59E0B', fontSize: 11, fontWeight: '600' }}>
                {rec.breakMins}m ☕
              </Text>
            </View>
            <View style={S.timeBlock}>
              <Text style={S.timeLabel}>▶ Resume</Text>
              <Text style={S.timeVal}>{fmtTime12(rec.breakEndTime)}</Text>
            </View>
          </>
        )}
      </View>
    </View>
  );
};

// ─── History Detail Modal ─────────────────────────────────────────────────────

const HistoryModal = ({
  day,
  visible,
  onClose,
}: {
  day: DayLog | null;
  visible: boolean;
  onClose: () => void;
}) => {
  if (!day) return null;
  const totalS = day.deepSecs + day.learnSecs + day.reviseSecs;
  const h = Math.floor(totalS / 3600), m = Math.floor((totalS % 3600) / 60);

  const handleShare = async () => {
    const msg =
`🎯 Deep Focus — Report
📅 ${day.date}

⏱  Total Study: ${h}h ${m}m
📊  Sessions: ${day.completedSessions}/${day.totalSessionsPlanned}
🎯  Deep Work: ${Math.floor(day.deepSecs / 60)}m
📖  Learning: ${Math.floor(day.learnSecs / 60)}m
🔁  Revision: ${Math.floor(day.reviseSecs / 60)}m
${day.sessions.map(s =>
  `\nSession ${s.sessionNum}: ${fmtTime12(s.startTime)} → ${fmtTime12(s.endTime)} (${s.durationMins}m work${s.breakMins ? ` + ${s.breakMins}m break` : ''})`
).join('')}

#DeepFocus #Productivity`;
    try { await Share.share({ message: msg, title: `Deep Focus ${day.date}` }); } catch (_) {}
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={S.modalOverlay}>
        <View style={S.modalCard}>
          {/* Header */}
          <View style={S.modalHeader}>
            <View>
              <Text style={S.modalTitle}>{day.date}</Text>
              <Text style={S.modalSub}>{day.completedSessions}/{day.totalSessionsPlanned} sessions · {h}h {pad(m)}m</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={S.modalClose} activeOpacity={0.7}>
              <Text style={S.modalCloseText}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* Stats grid */}
          <View style={S.summaryGrid}>
            {[
              { label: 'Deep Work', val: `${Math.floor(day.deepSecs / 60)}m`, color: '#3B8EF3' },
              { label: 'Learning',  val: `${Math.floor(day.learnSecs / 60)}m`, color: '#34D399' },
              { label: 'Revision',  val: `${Math.floor(day.reviseSecs / 60)}m`, color: '#F59E0B' },
              { label: 'Total',     val: `${h}h ${pad(m)}m`, color: '#FFF' },
            ].map(({ label, val, color }) => (
              <View key={label} style={S.summaryGridItem}>
                <Text style={[S.summaryGridVal, { color }]}>{val}</Text>
                <Text style={S.summaryGridKey}>{label}</Text>
              </View>
            ))}
          </View>

          {/* Bar chart */}
          <MiniBarChart sessions={day.sessions} />

          {/* Session list */}
          <ScrollView style={{ maxHeight: 220, marginTop: 14 }} showsVerticalScrollIndicator={false}>
            {day.sessions.map((rec, i) => (
              <View key={i} style={S.modalSessionRow}>
                <View style={[S.modalSessionDot, { backgroundColor: MODE_CFG[rec.mode].color }]} />
                <View style={{ flex: 1 }}>
                  <Text style={S.modalSessionTitle}>
                    Session {rec.sessionNum} · {MODE_CFG[rec.mode].label}
                  </Text>
                  <Text style={S.modalSessionSub}>
                    {fmtTime12(rec.startTime)} → {fmtTime12(rec.endTime)}
                    {rec.breakMins > 0 ? `  ·  ☕ ${rec.breakMins}m break` : '  ·  Last session'}
                  </Text>
                </View>
                <Text style={{ color: '#34D399', fontSize: 14 }}>✓</Text>
              </View>
            ))}
          </ScrollView>

          {/* Actions */}
          <View style={S.modalActions}>
            <TouchableOpacity style={S.modalBtnShare} onPress={handleShare} activeOpacity={0.85}>
              <Text style={S.modalBtnShareText}>📤  Share Report</Text>
            </TouchableOpacity>
            <TouchableOpacity style={S.modalBtnClose} onPress={onClose} activeOpacity={0.8}>
              <Text style={S.modalBtnCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

// ─── Main Screen ──────────────────────────────────────────────────────────────

const HomeScreen: React.FC = () => {

  // ── Navigation ────────────────────────────────────────────────────
  const [tab, setTab] = useState<NavTab>('dashboard');

  // ── Challenge ─────────────────────────────────────────────────────
  const [challenge, setChallenge] = useState<Challenge>(21);
  const [startDate, setStartDate] = useState(todayISO());

  // ── Setup ─────────────────────────────────────────────────────────
  const [totalMins,   setTotalMins]   = useState(120);
  const [sessionMins, setSessionMins] = useState(45);
  const [breakMins,   setBreakMins]   = useState(10);
  const [mode,        setMode]        = useState<Mode>('deep');

  // ── Phase engine ──────────────────────────────────────────────────
  const [phase,          setPhase]          = useState<Phase>('idle');
  const [currentSession, setCurrentSession] = useState(0);
  const [remainSecs,     setRemainSecs]     = useState(0);
  const [paused,         setPaused]         = useState(false);

  // ── Wall-clock refs ───────────────────────────────────────────────
  const endAtRef         = useRef<number | null>(null);
  const pausedRemainRef  = useRef<number>(0);
  const intervalRef      = useRef<ReturnType<typeof setInterval> | null>(null);
  const pulseAnim        = useRef(new Animated.Value(1)).current;
  const sessionStartRef  = useRef('');

  // ── Closure-safe mutable refs ─────────────────────────────────────
  const currentSessionRef  = useRef(0);
  const modeRef            = useRef<Mode>('deep');
  const sessionMinsRef     = useRef(45);
  const breakMinsRef       = useRef(10);
  const totalSessionsRef   = useRef(0);
  const phaseRef           = useRef<Phase>('idle');

  useEffect(() => { currentSessionRef.current = currentSession; }, [currentSession]);
  useEffect(() => { modeRef.current           = mode;           }, [mode]);
  useEffect(() => { phaseRef.current          = phase;          }, [phase]);

  // ── Day log ───────────────────────────────────────────────────────
  const [log, setLog] = useState<DayLog>({
    date: todayISO(), totalWorkMins: 120, sessionMins: 45, breakMins: 10,
    completedSessions: 0, totalSessionsPlanned: 0,
    deepSecs: 0, learnSecs: 0, reviseSecs: 0,
    sessions: [], startedAt: '', endedAt: '',
  });
  const [history,      setHistory]      = useState<DayLog[]>([]);
  const [selectedDay,  setSelectedDay]  = useState<DayLog | null>(null);
  const [historyModal, setHistoryModal] = useState(false);
  const [clockTick,    setClockTick]    = useState(0);

  // ── Live clock re-render ──────────────────────────────────────────
  useEffect(() => {
    const id = setInterval(() => setClockTick(t => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // ── Derived ───────────────────────────────────────────────────────
  const totalSessions = useMemo(
    () => Math.max(1, Math.floor(totalMins / sessionMins)),
    [totalMins, sessionMins]
  );

  // ── Persist log ───────────────────────────────────────────────────
  const persistLog = useCallback(async (updated: DayLog) => {
    try {
      const raw  = await AsyncStorage.getItem(STORAGE_KEY);
      const logs: DayLog[] = raw ? JSON.parse(raw) : [];
      const idx  = logs.findIndex(x => x.date === updated.date);
      if (idx >= 0) logs[idx] = updated; else logs.push(updated);
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(logs));
      setHistory(logs);
    } catch (_) {}
  }, []);

  // ── Persist timer state (survives app kill/reload) ─────────────────
  const persistTimerState = useCallback(async (
    endAt: number, ph: Phase, sess: number, m: Mode,
  ) => {
    try {
      await AsyncStorage.setItem(TIMER_KEY, JSON.stringify({
        endAt, phase: ph, currentSession: sess, mode: m,
        sessionMins: sessionMinsRef.current,
        breakMins:   breakMinsRef.current,
        totalSessions: totalSessionsRef.current,
      }));
    } catch (_) {}
  }, []);

  // ─────────────────────────────────────────────────────────────────
  // ── TIMER ENGINE
  //
  // The key architectural decision: startTick, beginSession, beginBreak,
  // onSessionComplete, onBreakComplete are ALL defined with useRef so they
  // can reference each other without circular dependency issues.
  // Each ref holds the latest function version.
  // ─────────────────────────────────────────────────────────────────

  const onSessionCompleteRef = useRef<(sessNum: number) => void>(() => {});
  const onBreakCompleteRef   = useRef<(sessNum: number) => void>(() => {});
  const beginBreakRef        = useRef<(sessNum: number) => void>(() => {});
  const beginSessionRef      = useRef<(num: number)    => void>(() => {});
  const startTickRef         = useRef<() => void>(() => {});

  // ── Pulse helpers ─────────────────────────────────────────────────
  const startPulse = useCallback(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.05, duration: 800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1.00, duration: 800, useNativeDriver: true }),
      ])
    ).start();
  }, [pulseAnim]);

  const stopPulse = useCallback(() => {
    pulseAnim.stopAnimation();
    Animated.timing(pulseAnim, { toValue: 1, duration: 150, useNativeDriver: true }).start();
  }, [pulseAnim]);

  // ── startTick ─────────────────────────────────────────────────────
  // Uses wall-clock endAtRef so it stays accurate when app is backgrounded.
  useEffect(() => {
    startTickRef.current = () => {
      clearInterval(intervalRef.current!);
      intervalRef.current = setInterval(() => {
        if (!endAtRef.current) return;
        const remaining = endAtRef.current - Date.now();
        const remainS   = Math.max(0, Math.ceil(remaining / 1000));
        setRemainSecs(remainS);

        // Accumulate study seconds (only during work session)
        if (phaseRef.current === 'session') {
          setLog(l => ({
            ...l,
            deepSecs:   modeRef.current === 'deep'   ? l.deepSecs   + 1 : l.deepSecs,
            learnSecs:  modeRef.current === 'learn'  ? l.learnSecs  + 1 : l.learnSecs,
            reviseSecs: modeRef.current === 'revise' ? l.reviseSecs + 1 : l.reviseSecs,
          }));
        }

        if (remaining <= 0) {
          endAtRef.current = null;
          if (phaseRef.current === 'session') {
            onSessionCompleteRef.current(currentSessionRef.current);
          } else if (phaseRef.current === 'break') {
            onBreakCompleteRef.current(currentSessionRef.current);
          }
        }
      }, 500);
    };
  });

  // ── beginSession ──────────────────────────────────────────────────
  useEffect(() => {
    beginSessionRef.current = (num: number) => {
      const sm    = sessionMinsRef.current;
      const endAt = Date.now() + sm * 60 * 1000;
      endAtRef.current       = endAt;
      sessionStartRef.current = nowISO();

      setCurrentSession(num);
      currentSessionRef.current = num;
      setPhase('session');
      phaseRef.current = 'session';
      setRemainSecs(sm * 60);
      setPaused(false);
      startPulse();
      persistTimerState(endAt, 'session', num, modeRef.current);

      // 🔊 "Start session X."
      speak(`Start session ${num}.`);

      setLog(l => ({
        ...l,
        startedAt: l.startedAt || nowISO(),
        totalWorkMins: totalMins,
        sessionMins: sm,
        breakMins: breakMinsRef.current,
        totalSessionsPlanned: totalSessionsRef.current,
      }));

      startTickRef.current();
    };
  });

  // ── beginBreak ────────────────────────────────────────────────────
  useEffect(() => {
    beginBreakRef.current = (sessNum: number) => {
      const bm    = breakMinsRef.current;
      const endAt = Date.now() + bm * 60 * 1000;
      endAtRef.current = endAt;

      setPhase('break');
      phaseRef.current = 'break';
      setRemainSecs(bm * 60);
      setPaused(false);
      startPulse();
      persistTimerState(endAt, 'break', sessNum, modeRef.current);

      // 🔊 "Now it's break time."
      speak(`Now it's break time. You have ${bm} minutes.`);

      startTickRef.current();
    };
  });

  // ── onSessionComplete ─────────────────────────────────────────────
  useEffect(() => {
    onSessionCompleteRef.current = (sessNum: number) => {
      clearInterval(intervalRef.current!);
      intervalRef.current = null;
      stopPulse();
      AsyncStorage.removeItem(TIMER_KEY);
      Vibration.vibrate(Platform.OS === 'android' ? [0, 400, 200, 400] : [400]);

      const endTime = nowISO();
      const isLast  = sessNum >= totalSessionsRef.current;
      const bm      = isLast ? 0 : breakMinsRef.current;

      const rec: SessionRecord = {
        sessionNum:     sessNum,
        mode:           modeRef.current,
        startTime:      sessionStartRef.current,
        endTime,
        breakStartTime: isLast ? '' : endTime,
        breakEndTime:   '',
        durationMins:   sessionMinsRef.current,
        breakMins:      bm,
        completed:      true,
      };

      // 🔊 "Xth session is done."
      speak(`${ordinal(sessNum)} session is done.`);

      setLog(l => {
        const updated: DayLog = {
          ...l,
          completedSessions: l.completedSessions + 1,
          endedAt: endTime,
          sessions: [...l.sessions, rec],
        };
        persistLog(updated);
        return updated;
      });

      if (isLast) {
        setPhase('done');
        phaseRef.current = 'done';
        // 🔊 "All sessions complete!"
        speak('All sessions complete. Excellent work today!');
      } else {
        // Auto-start break after short delay
        setTimeout(() => beginBreakRef.current(sessNum), 800);
      }
    };
  });

  // ── onBreakComplete ───────────────────────────────────────────────
  useEffect(() => {
    onBreakCompleteRef.current = (sessNum: number) => {
      clearInterval(intervalRef.current!);
      intervalRef.current = null;
      stopPulse();
      AsyncStorage.removeItem(TIMER_KEY);

      const breakEndTime = nowISO();

      // Fill in breakEndTime on the last session record
      setLog(l => {
        const sessions = [...l.sessions];
        const last = sessions[sessions.length - 1];
        if (last && last.sessionNum === sessNum) {
          sessions[sessions.length - 1] = { ...last, breakEndTime };
        }
        const updated = { ...l, sessions };
        persistLog(updated);
        return updated;
      });

      // 🔊 "Break over. Starting next session."
      speak('Break over. Starting next session.');
      setTimeout(() => beginSessionRef.current(sessNum + 1), 800);
    };
  });

  // ── Load persisted data on mount ──────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        const [c, l, t] = await Promise.all([
          AsyncStorage.getItem(CHALLENGE_KEY),
          AsyncStorage.getItem(STORAGE_KEY),
          AsyncStorage.getItem(TIMER_KEY),
        ]);
        if (c) {
          const p = JSON.parse(c);
          setChallenge(p.days);
          setStartDate(p.startDate);
        }
        if (l) {
          const logs: DayLog[] = JSON.parse(l);
          setHistory(logs);
          const today = logs.find(x => x.date === todayISO());
          if (today) setLog(today);
        }
        if (t) {
          const saved = JSON.parse(t);
          const remaining = saved.endAt - Date.now();
          if (remaining > 0) {
            // Restore running timer after app kill/reload
            sessionMinsRef.current   = saved.sessionMins;
            breakMinsRef.current     = saved.breakMins;
            totalSessionsRef.current = saved.totalSessions;
            modeRef.current          = saved.mode;
            currentSessionRef.current = saved.currentSession;
            endAtRef.current          = saved.endAt;
            setMode(saved.mode);
            setCurrentSession(saved.currentSession);
            setPhase(saved.phase);
            phaseRef.current = saved.phase;
            setRemainSecs(Math.ceil(remaining / 1000));
            startPulse();
            startTickRef.current();
          } else {
            AsyncStorage.removeItem(TIMER_KEY);
          }
        }
      } catch (_) {}
    })();
    return () => { clearInterval(intervalRef.current!); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── AppState: re-sync on foreground ───────────────────────────────
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active' && endAtRef.current && !paused) {
        const remaining = endAtRef.current - Date.now();
        if (remaining <= 0) {
          endAtRef.current = null;
          if (phaseRef.current === 'session') {
            onSessionCompleteRef.current(currentSessionRef.current);
          } else if (phaseRef.current === 'break') {
            onBreakCompleteRef.current(currentSessionRef.current);
          }
        } else {
          setRemainSecs(Math.ceil(remaining / 1000));
          startTickRef.current();
        }
      }
    });
    return () => sub.remove();
  }, [paused]);

  // ── Start plan ────────────────────────────────────────────────────
  const startPlan = useCallback(() => {
    sessionMinsRef.current   = sessionMins;
    breakMinsRef.current     = breakMins;
    totalSessionsRef.current = totalSessions;
    modeRef.current          = mode;

    setLog({
      date: todayISO(),
      totalWorkMins: totalMins,
      sessionMins,
      breakMins,
      completedSessions: 0,
      totalSessionsPlanned: totalSessions,
      deepSecs: 0, learnSecs: 0, reviseSecs: 0,
      sessions: [],
      startedAt: '',
      endedAt: '',
    });

    beginSessionRef.current(1);
  }, [sessionMins, breakMins, totalSessions, mode, totalMins]);

  // ── Pause / resume ────────────────────────────────────────────────
  const pauseResume = useCallback(() => {
    if (paused) {
      const endAt = Date.now() + pausedRemainRef.current;
      endAtRef.current = endAt;
      persistTimerState(endAt, phaseRef.current, currentSessionRef.current, modeRef.current);
      setPaused(false);
      startPulse();
      startTickRef.current();
    } else {
      pausedRemainRef.current = endAtRef.current ? endAtRef.current - Date.now() : 0;
      endAtRef.current = null;
      clearInterval(intervalRef.current!);
      intervalRef.current = null;
      setPaused(true);
      stopPulse();
      AsyncStorage.removeItem(TIMER_KEY);
    }
  }, [paused, startPulse, stopPulse, persistTimerState]);

  // ── Stop all ──────────────────────────────────────────────────────
  const stopAll = useCallback(() => {
    clearInterval(intervalRef.current!);
    intervalRef.current = null;
    endAtRef.current = null;
    setPhase('idle');
    phaseRef.current = 'idle';
    setPaused(false);
    setCurrentSession(0);
    setRemainSecs(0);
    stopPulse();
    AsyncStorage.removeItem(TIMER_KEY);
  }, [stopPulse]);

  // ── Challenge select ──────────────────────────────────────────────
  const selectChallenge = useCallback(async (days: Challenge) => {
    const today = todayISO();
    setChallenge(days);
    setStartDate(today);
    try {
      await AsyncStorage.setItem(CHALLENGE_KEY, JSON.stringify({ days, startDate: today }));
    } catch (_) {}
  }, []);

  // ── Share summary ─────────────────────────────────────────────────
  const shareSummary = useCallback(async () => {
    const totalStudySecs = log.deepSecs + log.learnSecs + log.reviseSecs;
    const h = Math.floor(totalStudySecs / 3600);
    const m = Math.floor((totalStudySecs % 3600) / 60);
    const msg =
`🎯 Deep Focus — Daily Report
📅 ${new Date().toDateString()}

⏱  Total Study: ${h}h ${m}m
📊  Sessions: ${log.completedSessions} / ${log.totalSessionsPlanned}
🎯  Deep Work: ${Math.floor(log.deepSecs / 60)}m
📖  Learning: ${Math.floor(log.learnSecs / 60)}m
🔁  Revision: ${Math.floor(log.reviseSecs / 60)}m

🏆  Challenge: Day ${currentDay} / ${challenge} (${completion}%)

#DeepFocus #Productivity #StudyChallenge`;
    try { await Share.share({ message: msg, title: 'Deep Focus Daily Report' }); } catch (_) {}
  }, [log, challenge]);

  // ── Derived UI values ─────────────────────────────────────────────
  const now         = new Date();
  const startD      = new Date(startDate);
  const currentDay  = Math.min(
    Math.floor((now.getTime() - startD.getTime()) / 86_400_000) + 1, challenge
  );
  const completion  = Math.round((currentDay / challenge) * 100);
  const totalStudySecs = log.deepSecs + log.learnSecs + log.reviseSecs;
  const totalNonZero   = totalStudySecs || 1;
  const dwPct = Math.round(log.deepSecs   / totalNonZero * 100);
  const lnPct = Math.round(log.learnSecs  / totalNonZero * 100);
  const rvPct = 100 - dwPct - lnPct;
  const modeColor  = MODE_CFG[mode].color;
  const phaseColor = phase === 'break' ? '#F59E0B' : modeColor;

  const sessionPct = phase === 'session' && sessionMinsRef.current > 0
    ? Math.round(((sessionMinsRef.current * 60 - remainSecs) / (sessionMinsRef.current * 60)) * 100)
    : 0;
  const breakPct = phase === 'break' && breakMinsRef.current > 0
    ? Math.round(((breakMinsRef.current * 60 - remainSecs) / (breakMinsRef.current * 60)) * 100)
    : 0;
  const progressPct = phase === 'session' ? sessionPct : breakPct;

  const phaseLabel =
    phase === 'session'
      ? `${MODE_CFG[mode].emoji}  Session ${currentSession} of ${totalSessionsRef.current} · ${MODE_CFG[mode].label}`
      : phase === 'break'
      ? `☕  Break · Session ${currentSession + 1} starts automatically`
      : phase === 'done'
      ? '🏆  All sessions complete!'
      : '⚡  Ready to focus';

  // ─── RENDER ───────────────────────────────────────────────────────

  return (
    <SafeAreaView style={S.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0A0E1A" />

      {/* ══ DASHBOARD TAB ══ */}
      {tab === 'dashboard' && (
        <ScrollView
          style={S.scroll}
          contentContainerStyle={S.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Header */}
          <View style={S.header}>
            <View>
              <Text style={S.logoDeep}>DEEP</Text>
              <Text style={S.logoFocus}>FOCUS</Text>
              <Text style={S.logoSub}>Stay focused. Stay productive.</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={S.dayLabel}>DAY</Text>
              <Text style={S.dayNum}>
                {currentDay}{' '}
                <Text style={{ color: '#3B8EF3' }}>/ {challenge}</Text>
              </Text>
              <Text style={S.dateStr}>
                📅 {pad(now.getDate())} · {pad(now.getMonth() + 1)} · {now.getFullYear()}
              </Text>
              <Text style={S.clockStr}>
                {pad(now.getHours())}:{pad(now.getMinutes())}:{pad(now.getSeconds())}
              </Text>
            </View>
          </View>

          {/* Challenge chips */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ marginBottom: 14 }}
            contentContainerStyle={{ paddingRight: 8 }}
          >
            {CHALLENGES.map(({ label, days }) => (
              <TouchableOpacity
                key={days}
                onPress={() => selectChallenge(days)}
                style={[S.challengeChip, challenge === days && S.challengeChipActive]}
                activeOpacity={0.7}
              >
                <Text style={[S.challengeChipText, challenge === days && S.challengeChipTextActive]}>
                  {label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {/* ── SETUP (idle / done) ── */}
          {(phase === 'idle' || phase === 'done') && (
            <View style={S.setupCard}>
              <Text style={S.sectionTitle}>📐  CONFIGURE YOUR FOCUS PLAN</Text>
              <Text style={S.setupHint}>
                Set all three options, then press Start. Everything runs automatically after that.
              </Text>

              {/* ① Total work time */}
              <View style={S.setupBlock}>
                <Text style={S.setupLabel}>① Total Work Time</Text>
                <View style={S.chipRow}>
                  {TOTAL_PRESETS.map(m => (
                    <Chip key={m} label={fmtMins(m)} active={totalMins === m}
                      color="#3B8EF3" onPress={() => setTotalMins(m)} />
                  ))}
                </View>
                <View style={S.customRow}>
                  <Text style={S.customLabel}>Custom (mins):</Text>
                  <TextInput
                    style={S.customInput}
                    keyboardType="numeric"
                    value={String(totalMins)}
                    onChangeText={v => { const n = parseInt(v); if (!isNaN(n) && n > 0) setTotalMins(n); }}
                    placeholderTextColor="#374151"
                  />
                </View>
              </View>

              {/* ② Session duration */}
              <View style={S.setupBlock}>
                <Text style={S.setupLabel}>② Session Duration</Text>
                <View style={S.chipRow}>
                  {SESSION_PRESETS.map(m => (
                    <Chip key={m} label={`${m}m`} active={sessionMins === m}
                      color="#34D399" onPress={() => setSessionMins(m)} />
                  ))}
                </View>
                <View style={S.customRow}>
                  <Text style={S.customLabel}>Custom (mins):</Text>
                  <TextInput
                    style={S.customInput}
                    keyboardType="numeric"
                    value={String(sessionMins)}
                    onChangeText={v => { const n = parseInt(v); if (!isNaN(n) && n > 0) setSessionMins(n); }}
                    placeholderTextColor="#374151"
                  />
                </View>
              </View>

              {/* ③ Break duration */}
              <View style={S.setupBlock}>
                <Text style={S.setupLabel}>③ Break Between Sessions</Text>
                <View style={S.chipRow}>
                  {BREAK_PRESETS.map(m => (
                    <Chip key={m} label={`${m}m`} active={breakMins === m}
                      color="#F59E0B" onPress={() => setBreakMins(m)} />
                  ))}
                </View>
                <View style={S.customRow}>
                  <Text style={S.customLabel}>Custom (mins):</Text>
                  <TextInput
                    style={S.customInput}
                    keyboardType="numeric"
                    value={String(breakMins)}
                    onChangeText={v => { const n = parseInt(v); if (!isNaN(n) && n > 0) setBreakMins(n); }}
                    placeholderTextColor="#374151"
                  />
                </View>
              </View>

              {/* Plan preview */}
              {totalSessions > 0 && (
                <View style={S.planPreview}>
                  <Text style={S.planTitle}>Your Focus Plan</Text>
                  <Text style={S.planDetail}>
                    {totalSessions} sessions × {fmtMins(sessionMins)} work + {fmtMins(breakMins)} break
                  </Text>
                  <Text style={S.planDetail}>
                    Total: ~{fmtMins(totalSessions * sessionMins + (totalSessions - 1) * breakMins)}
                  </Text>
                  <View style={S.planFlow}>
                    {Array.from({ length: Math.min(totalSessions, 6) }).map((_, i) => (
                      <React.Fragment key={i}>
                        <View style={[S.planBlock, { backgroundColor: modeColor + '33', borderColor: modeColor }]}>
                          <Text style={[S.planBlockText, { color: modeColor }]}>{fmtMins(sessionMins)}</Text>
                        </View>
                        {i < Math.min(totalSessions, 6) - 1 && (
                          <View style={S.planBreakBlock}>
                            <Text style={S.planBreakText}>☕{fmtMins(breakMins)}</Text>
                          </View>
                        )}
                      </React.Fragment>
                    ))}
                    {totalSessions > 6 && (
                      <Text style={{ color: '#4A5568', fontSize: 12, alignSelf: 'center' }}>
                        +{totalSessions - 6} more
                      </Text>
                    )}
                  </View>
                </View>
              )}

              {/* ④ Mode */}
              <Text style={[S.setupLabel, { marginTop: 14 }]}>④ Mode</Text>
              <View style={S.modeTabs}>
                {(['deep', 'learn', 'revise'] as Mode[]).map(m => {
                  const cfg = MODE_CFG[m];
                  const isA = mode === m;
                  return (
                    <TouchableOpacity
                      key={m}
                      onPress={() => setMode(m)}
                      style={[S.modeTab, isA && { backgroundColor: cfg.bg, borderColor: cfg.color }]}
                      activeOpacity={0.7}
                    >
                      <Text style={{ fontSize: 20 }}>{cfg.emoji}</Text>
                      <Text style={[S.modeTabText, isA && { color: cfg.color, fontWeight: '700' }]}>
                        {cfg.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TouchableOpacity
                style={[S.btnStart, { backgroundColor: modeColor }]}
                onPress={startPlan}
                activeOpacity={0.85}
              >
                <Text style={S.btnStartText}>
                  ▶  Start {totalSessions} Sessions — Fully Automated
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* ── ACTIVE TIMER ── */}
          {(phase === 'session' || phase === 'break') && (
            <View style={S.timerCard}>
              <Text style={S.phaseLabel}>{phaseLabel}</Text>

              {/* Session progress dots */}
              <View style={S.dotsRow}>
                {Array.from({ length: Math.min(totalSessionsRef.current, 20) }).map((_, i) => (
                  <View
                    key={i}
                    style={[
                      S.dot,
                      i < log.completedSessions && S.dotDone,
                      i === currentSession - 1 && phase === 'session' && S.dotActive,
                    ]}
                  />
                ))}
              </View>

              {/* Countdown */}
              <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
                <Text style={[S.timerDisplay, { color: phaseColor }]}>
                  {fmtClock(remainSecs)}
                </Text>
              </Animated.View>

              <Text style={S.timerSub}>
                {paused
                  ? '⏸  Paused'
                  : phase === 'session'
                  ? `${fmtMins(sessionMinsRef.current)} session · ${progressPct}% done`
                  : `Break · ${progressPct}% done · next session starts automatically`}
              </Text>

              {/* Progress bar */}
              <View style={S.progressBarBg}>
                <View style={[S.progressBarFill, {
                  width: `${progressPct}%` as any,
                  backgroundColor: phaseColor,
                }]} />
              </View>

              {/* Controls */}
              <View style={S.timerControls}>
                <TouchableOpacity style={S.btnSec} onPress={stopAll} activeOpacity={0.8}>
                  <Text style={S.btnSecText}>⏹</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[S.btnMain, { backgroundColor: paused ? '#34D399' : phaseColor }]}
                  onPress={pauseResume}
                  activeOpacity={0.85}
                >
                  <Text style={S.btnMainText}>{paused ? '▶  Resume' : '⏸  Pause'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={S.btnSec} onPress={shareSummary} activeOpacity={0.8}>
                  <Text style={S.btnSecText}>📤</Text>
                </TouchableOpacity>
              </View>

              <Text style={S.autoNote}>
                ✅  Fully automated · sessions and breaks cycle without any interaction
              </Text>
            </View>
          )}

          {/* Stat cards */}
          <View style={S.statRow}>
            <View style={S.statCard}>
              <Text style={{ fontSize: 22 }}>⏱</Text>
              <Text style={S.statLabel}>STUDY TIME</Text>
              <Text style={S.statVal}>{fmtSecs(totalStudySecs)}</Text>
              <Text style={S.statSub}>Live today</Text>
            </View>
            <View style={S.statCard}>
              <Text style={{ fontSize: 22 }}>📊</Text>
              <Text style={S.statLabel}>SESSIONS</Text>
              <Text style={S.statVal}>
                {log.completedSessions}
                <Text style={S.statUnit}> / {log.totalSessionsPlanned || totalSessions}x</Text>
              </Text>
              <Text style={S.statSub}>Completed</Text>
            </View>
          </View>

          {/* Challenge progress */}
          <View style={S.card}>
            <Text style={S.sectionTitle}>CHALLENGE PROGRESS</Text>
            <View style={S.progressMeta}>
              <View>
                <Text style={S.metaKey2}>CURRENT DAY</Text>
                <Text style={[S.metaVal3, { color: '#3B8EF3' }]}>{currentDay} / {challenge}</Text>
              </View>
              <View>
                <Text style={S.metaKey2}>COMPLETION</Text>
                <Text style={[S.metaVal3, { color: '#34D399' }]}>{completion}%</Text>
              </View>
              <View>
                <Text style={S.metaKey2}>TREND</Text>
                <Text style={{ fontSize: 12, color: '#3B8EF3', marginTop: 4, fontWeight: '600' }}>
                  🚀 Going Strong
                </Text>
              </View>
            </View>
            <View style={S.progressBarBg}>
              <View style={[S.progressBarFill, { width: `${completion}%` as any, backgroundColor: '#3B8EF3' }]} />
            </View>
          </View>

          {/* Time distribution */}
          <View style={S.card}>
            <Text style={S.sectionTitle}>TIME DISTRIBUTION</Text>
            {[
              { label: 'Deep Work', pct: dwPct, color: '#3B8EF3', secs: log.deepSecs },
              { label: 'Learning',  pct: lnPct, color: '#34D399', secs: log.learnSecs },
              { label: 'Revision',  pct: rvPct, color: '#F59E0B', secs: log.reviseSecs },
            ].map(({ label, pct, color, secs }) => (
              <View key={label} style={{ marginBottom: 12 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={[S.distDot, { backgroundColor: color }]} />
                    <Text style={S.distLabel}>{label}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Text style={[S.distPct, { color }]}>{totalStudySecs > 0 ? pct : 0}%</Text>
                    <Text style={S.distHr}>{(secs / 3600).toFixed(1)} HRS</Text>
                  </View>
                </View>
                <View style={S.distBarBg}>
                  <View style={[S.distBarFill, {
                    width: `${totalStudySecs > 0 ? pct : 0}%` as any,
                    backgroundColor: color,
                  }]} />
                </View>
              </View>
            ))}
          </View>

          <View style={{ height: 20 }} />
        </ScrollView>
      )}

      {/* ══ TODAY'S HISTORY TAB ══ */}
      {tab === 'today' && (
        <ScrollView
          style={S.scroll}
          contentContainerStyle={S.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={S.pageHeader}>
            <Text style={S.pageTitle}>📋  Today's Sessions</Text>
            <Text style={S.pageSub}>{now.toDateString()}</Text>
          </View>

          {/* Summary strip */}
          <View style={S.summaryStrip}>
            <View style={S.stripItem}>
              <Text style={S.stripVal}>{fmtSecs(totalStudySecs)}</Text>
              <Text style={S.stripKey}>Total Study</Text>
            </View>
            <View style={S.stripDivider} />
            <View style={S.stripItem}>
              <Text style={[S.stripVal, { color: '#34D399' }]}>{log.completedSessions}</Text>
              <Text style={S.stripKey}>Completed</Text>
            </View>
            <View style={S.stripDivider} />
            <View style={S.stripItem}>
              <Text style={[S.stripVal, { color: '#3B8EF3' }]}>{log.totalSessionsPlanned}</Text>
              <Text style={S.stripKey}>Planned</Text>
            </View>
            <View style={S.stripDivider} />
            <View style={S.stripItem}>
              <Text style={[S.stripVal, { color: '#F59E0B' }]}>{log.breakMins}m</Text>
              <Text style={S.stripKey}>Break</Text>
            </View>
          </View>

          {log.sessions.length === 0 ? (
            <View style={S.emptyState}>
              <Text style={S.emptyIcon}>🎯</Text>
              <Text style={S.emptyTitle}>No sessions yet today</Text>
              <Text style={S.emptySub}>Go to Dashboard and start your focus plan.</Text>
              <TouchableOpacity style={S.emptyBtn} onPress={() => setTab('dashboard')} activeOpacity={0.8}>
                <Text style={S.emptyBtnText}>Go to Dashboard</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              {log.sessions.map((rec, i) => (
                <SessionCard key={i} rec={rec} />
              ))}

              {/* Live session card */}
              {phase === 'session' && (
                <View style={[S.sessionCard, { borderColor: modeColor, borderWidth: 1.5 }]}>
                  <View style={S.sessionCardHeader}>
                    <View style={[S.sessionBadge, { backgroundColor: MODE_CFG[mode].bg }]}>
                      <Text style={[S.sessionBadgeText, { color: modeColor }]}>
                        {MODE_CFG[mode].emoji}  Session {currentSession} · In Progress
                      </Text>
                    </View>
                    <View style={[S.statusBadge, { backgroundColor: modeColor + '33' }]}>
                      <Text style={[S.statusText, { color: modeColor }]}>🔴 Live</Text>
                    </View>
                  </View>
                  <Text style={{ color: '#9CA3AF', fontSize: 13, marginTop: 6 }}>
                    Time remaining:{' '}
                    <Text style={{ color: modeColor, fontWeight: '700' }}>{fmtClock(remainSecs)}</Text>
                  </Text>
                </View>
              )}

              {phase === 'break' && (
                <View style={[S.sessionCard, { borderColor: '#F59E0B', borderWidth: 1.5 }]}>
                  <View style={S.sessionCardHeader}>
                    <View style={[S.sessionBadge, { backgroundColor: '#F59E0B22' }]}>
                      <Text style={[S.sessionBadgeText, { color: '#F59E0B' }]}>
                        ☕  Break · Session {currentSession + 1} coming up
                      </Text>
                    </View>
                    <View style={[S.statusBadge, { backgroundColor: '#F59E0B33' }]}>
                      <Text style={[S.statusText, { color: '#F59E0B' }]}>🟡 Break</Text>
                    </View>
                  </View>
                  <Text style={{ color: '#9CA3AF', fontSize: 13, marginTop: 6 }}>
                    Break ends in:{' '}
                    <Text style={{ color: '#F59E0B', fontWeight: '700' }}>{fmtClock(remainSecs)}</Text>
                  </Text>
                </View>
              )}

              <TouchableOpacity style={[S.shareBtn, { marginTop: 12 }]} onPress={shareSummary} activeOpacity={0.8}>
                <Text style={S.shareBtnText}>📤  Share Today's Report</Text>
              </TouchableOpacity>
            </>
          )}
          <View style={{ height: 20 }} />
        </ScrollView>
      )}

      {/* ══ HISTORY TAB ══ */}
      {tab === 'history' && (
        <ScrollView
          style={S.scroll}
          contentContainerStyle={S.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={S.pageHeader}>
            <Text style={S.pageTitle}>📈  Study History</Text>
            <Text style={S.pageSub}>Tap any day to see full details</Text>
          </View>

          {history.length === 0 ? (
            <View style={S.emptyState}>
              <Text style={S.emptyIcon}>📊</Text>
              <Text style={S.emptyTitle}>No history yet</Text>
              <Text style={S.emptySub}>Complete your first session to build your study history.</Text>
            </View>
          ) : (
            history.slice().reverse().map((d, i) => {
              const totalS = d.deepSecs + d.learnSecs + d.reviseSecs;
              const h = Math.floor(totalS / 3600);
              const m = Math.floor((totalS % 3600) / 60);
              return (
                <TouchableOpacity
                  key={i}
                  style={S.historyDayCard}
                  activeOpacity={0.8}
                  onPress={() => { setSelectedDay(d); setHistoryModal(true); }}
                >
                  <View style={S.historyDayHeader}>
                    <Text style={S.historyDayDate}>{d.date}</Text>
                    <Text style={S.historyDayTime}>{h}h {pad(m)}m</Text>
                  </View>
                  <Text style={S.historyDayMetaText}>
                    {d.completedSessions}/{d.totalSessionsPlanned} sessions ·{' '}
                    {fmtMins(d.sessionMins)}/session · {fmtMins(d.breakMins)} break
                  </Text>
                  <View style={S.historyBars}>
                    {[
                      { color: '#3B8EF3', secs: d.deepSecs,   label: 'Deep'   },
                      { color: '#34D399', secs: d.learnSecs,  label: 'Learn'  },
                      { color: '#F59E0B', secs: d.reviseSecs, label: 'Revise' },
                    ].map(({ color, secs, label }) => {
                      const pct = totalS > 0 ? Math.round(secs / totalS * 100) : 0;
                      return (
                        <View key={label} style={{ flex: 1 }}>
                          <View style={S.distBarBg}>
                            <View style={[S.distBarFill, {
                              width: `${pct}%` as any,
                              backgroundColor: color,
                            }]} />
                          </View>
                          <Text style={[S.historyBarLabel, { color }]}>{label} {pct}%</Text>
                        </View>
                      );
                    })}
                  </View>
                  <Text style={{ color: '#4A5568', fontSize: 10, marginTop: 4 }}>
                    Tap to see full session details →
                  </Text>
                </TouchableOpacity>
              );
            })
          )}
          <View style={{ height: 20 }} />
        </ScrollView>
      )}

      {/* ══ BOTTOM NAV ══ */}
      <View style={S.bottomNav}>
        {([
          { key: 'dashboard', icon: '🏠', label: 'Dashboard'      },
          { key: 'today',     icon: '📋', label: "Today's History" },
          { key: 'history',   icon: '📈', label: 'All History'     },
        ] as { key: NavTab; icon: string; label: string }[]).map(({ key, icon, label }) => {
          const isActive = tab === key;
          return (
            <TouchableOpacity
              key={key}
              style={S.navItem}
              onPress={() => setTab(key)}
              activeOpacity={0.7}
            >
              {isActive && <View style={S.navIndicator} />}
              <Text style={[S.navIcon, isActive && { opacity: 1 }]}>{icon}</Text>
              <Text style={[S.navLabel, isActive && S.navLabelActive]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* ══ HISTORY DETAIL MODAL ══ */}
      <HistoryModal
        visible={historyModal}
        day={selectedDay}
        onClose={() => setHistoryModal(false)}
      />
    </SafeAreaView>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const S = StyleSheet.create({
  root:          { flex: 1, backgroundColor: '#0A0E1A' },
  scroll:        { flex: 1 },
  scrollContent: { padding: 16 },

  // Header
  header:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 },
  logoDeep:  { fontSize: 28, fontWeight: '700', color: '#FFF',    letterSpacing: 1, lineHeight: 32 },
  logoFocus: { fontSize: 28, fontWeight: '700', color: '#3B8EF3', letterSpacing: 1, lineHeight: 32 },
  logoSub:   { fontSize: 11, color: '#4A5568', marginTop: 4 },
  dayLabel:  { fontSize: 10, color: '#4A5568', letterSpacing: 2, textAlign: 'right' },
  dayNum:    { fontSize: 26, fontWeight: '700', color: '#FFF', textAlign: 'right' },
  dateStr:   { fontSize: 11, color: '#3B8EF3', marginTop: 2 },
  clockStr:  { fontSize: 13, color: '#6B7280', fontVariant: ['tabular-nums'] },

  // Challenge chips
  challengeChip:          { backgroundColor: '#111827', borderWidth: 1, borderColor: '#1E293B', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6, marginRight: 6 },
  challengeChipActive:    { backgroundColor: '#3B8EF3', borderColor: '#3B8EF3' },
  challengeChipText:      { fontSize: 11, color: '#9CA3AF', fontWeight: '500' },
  challengeChipTextActive:{ color: '#FFF', fontWeight: '700' },

  // Setup
  setupCard:   { backgroundColor: '#111827', borderWidth: 1, borderColor: '#1E293B', borderRadius: 16, padding: 16, marginBottom: 14 },
  sectionTitle:{ fontSize: 11, color: '#4A5568', letterSpacing: 2, marginBottom: 8 },
  setupHint:   { fontSize: 12, color: '#374151', marginBottom: 14, lineHeight: 18 },
  setupBlock:  { marginBottom: 16, backgroundColor: '#0D1117', borderRadius: 12, padding: 12 },
  setupLabel:  { fontSize: 13, color: '#9CA3AF', fontWeight: '700', marginBottom: 10 },
  chipRow:     { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 },
  chip2:       { backgroundColor: '#111827', borderWidth: 1, borderColor: '#1E293B', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  chip2Text:   { fontSize: 12, color: '#9CA3AF' },
  customRow:   { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  customLabel: { fontSize: 11, color: '#4A5568' },
  customInput: { backgroundColor: '#0D1117', borderWidth: 1, borderColor: '#1E293B', borderRadius: 8, color: '#FFF', paddingHorizontal: 10, paddingVertical: 6, width: 80, fontSize: 14, textAlign: 'center' },

  // Plan preview
  planPreview:   { backgroundColor: '#0D1117', borderRadius: 12, padding: 14, marginTop: 8 },
  planTitle:     { fontSize: 12, color: '#9CA3AF', fontWeight: '700', marginBottom: 4 },
  planDetail:    { fontSize: 11, color: '#4A5568', marginBottom: 2 },
  planFlow:      { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4, marginTop: 10 },
  planBlock:     { borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5 },
  planBlockText: { fontSize: 11, fontWeight: '700' },
  planBreakBlock:{ paddingHorizontal: 4 },
  planBreakText: { fontSize: 10, color: '#F59E0B' },

  // Mode tabs
  modeTabs:    { flexDirection: 'row', gap: 8, marginBottom: 14 },
  modeTab:     { flex: 1, alignItems: 'center', paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: '#1E293B', backgroundColor: '#0D1117' },
  modeTabText: { fontSize: 11, color: '#4A5568', fontWeight: '500', marginTop: 4 },
  btnStart:    { borderRadius: 14, padding: 14, alignItems: 'center', marginTop: 4 },
  btnStartText:{ fontSize: 15, fontWeight: '700', color: '#FFF' },

  // Timer
  timerCard:      { backgroundColor: '#111827', borderWidth: 1, borderColor: '#1E293B', borderRadius: 16, padding: 16, marginBottom: 14 },
  phaseLabel:     { fontSize: 13, color: '#9CA3AF', textAlign: 'center', marginBottom: 12, fontWeight: '600' },
  dotsRow:        { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
  dot:            { width: 10, height: 10, borderRadius: 5, backgroundColor: '#1E293B' },
  dotDone:        { backgroundColor: '#34D399' },
  dotActive:      { backgroundColor: '#3B8EF3', transform: [{ scale: 1.3 }] },
  timerDisplay:   { fontSize: 64, fontWeight: '700', color: '#FFF', textAlign: 'center', letterSpacing: 4, fontVariant: ['tabular-nums'], marginVertical: 6 },
  timerSub:       { fontSize: 11, color: '#4A5568', textAlign: 'center', marginBottom: 10 },
  progressBarBg:  { height: 5, backgroundColor: '#0D1117', borderRadius: 3, overflow: 'hidden', marginBottom: 14 },
  progressBarFill:{ height: 5, borderRadius: 3 },
  timerControls:  { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10 },
  btnMain:        { borderRadius: 12, paddingHorizontal: 28, paddingVertical: 13 },
  btnMainText:    { fontSize: 15, fontWeight: '700', color: '#FFF' },
  btnSec:         { backgroundColor: '#1E293B', borderRadius: 12, width: 46, height: 46, alignItems: 'center', justifyContent: 'center' },
  btnSecText:     { fontSize: 20, color: '#9CA3AF' },
  autoNote:       { fontSize: 10, color: '#374151', textAlign: 'center', marginTop: 8 },

  // Stat cards
  statRow:  { flexDirection: 'row', gap: 10, marginBottom: 14 },
  statCard: { flex: 1, backgroundColor: '#111827', borderWidth: 1, borderColor: '#1E293B', borderRadius: 14, padding: 14 },
  statLabel:{ fontSize: 10, color: '#4A5568', letterSpacing: 1, marginTop: 6, marginBottom: 4 },
  statVal:  { fontSize: 16, fontWeight: '700', color: '#FFF' },
  statUnit: { fontSize: 12, fontWeight: '400', color: '#9CA3AF' },
  statSub:  { fontSize: 10, color: '#4A5568', marginTop: 3 },

  // Card
  card:         { backgroundColor: '#111827', borderWidth: 1, borderColor: '#1E293B', borderRadius: 16, padding: 16, marginBottom: 14 },
  progressMeta: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 },
  metaKey2:     { fontSize: 9, color: '#4A5568', letterSpacing: 1, marginBottom: 3 },
  metaVal3:     { fontSize: 18, fontWeight: '700', color: '#FFF' },
  distDot:      { width: 7, height: 7, borderRadius: 4 },
  distLabel:    { fontSize: 12, color: '#9CA3AF', fontWeight: '500' },
  distPct:      { fontSize: 12, fontWeight: '700' },
  distHr:       { fontSize: 11, color: '#4A5568' },
  distBarBg:    { height: 4, backgroundColor: '#0D1117', borderRadius: 2, overflow: 'hidden' },
  distBarFill:  { height: 4, borderRadius: 2 },

  // Today tab
  pageHeader:  { marginBottom: 16 },
  pageTitle:   { fontSize: 22, fontWeight: '700', color: '#FFF' },
  pageSub:     { fontSize: 12, color: '#4A5568', marginTop: 4 },
  summaryStrip:{ flexDirection: 'row', backgroundColor: '#111827', borderRadius: 14, padding: 14, marginBottom: 16, borderWidth: 1, borderColor: '#1E293B' },
  stripItem:   { flex: 1, alignItems: 'center' },
  stripVal:    { fontSize: 16, fontWeight: '700', color: '#FFF' },
  stripKey:    { fontSize: 9, color: '#4A5568', marginTop: 3 },
  stripDivider:{ width: 1, backgroundColor: '#1E293B', marginHorizontal: 4 },

  // Session cards
  sessionCard:       { backgroundColor: '#111827', borderWidth: 1, borderColor: '#1E293B', borderRadius: 14, padding: 14, marginBottom: 10 },
  sessionCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  sessionBadge:      { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  sessionBadgeText:  { fontSize: 13, fontWeight: '700' },
  statusBadge:       { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  statusDone:        { backgroundColor: '#34D39922' },
  statusText:        { fontSize: 11, color: '#34D399', fontWeight: '600' },
  sessionRow:        { flexDirection: 'row', gap: 12, marginBottom: 10 },
  sessionMeta:       { flex: 1, backgroundColor: '#0D1117', borderRadius: 8, padding: 8 },
  metaKey:           { fontSize: 9, color: '#4A5568', letterSpacing: 1, marginBottom: 3 },
  metaVal2:          { fontSize: 14, fontWeight: '700', color: '#FFF' },
  sessionTimeRow:    { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  timeBlock:         { alignItems: 'center' },
  timeLabel:         { fontSize: 9, color: '#4A5568', marginBottom: 2 },
  timeVal:           { fontSize: 13, fontWeight: '600', color: '#9CA3AF' },
  timeArrow:         { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 },

  // Empty state
  emptyState:   { alignItems: 'center', padding: 40 },
  emptyIcon:    { fontSize: 48, marginBottom: 16 },
  emptyTitle:   { fontSize: 18, fontWeight: '700', color: '#FFF', marginBottom: 8 },
  emptySub:     { fontSize: 13, color: '#4A5568', textAlign: 'center', lineHeight: 20 },
  emptyBtn:     { marginTop: 20, backgroundColor: '#3B8EF3', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 },
  emptyBtnText: { color: '#FFF', fontWeight: '700', fontSize: 14 },
  shareBtn:     { backgroundColor: '#1E293B', borderRadius: 12, padding: 14, alignItems: 'center' },
  shareBtnText: { color: '#9CA3AF', fontWeight: '600', fontSize: 14 },

  // History tab
  historyDayCard:    { backgroundColor: '#111827', borderWidth: 1, borderColor: '#1E293B', borderRadius: 14, padding: 14, marginBottom: 12 },
  historyDayHeader:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  historyDayDate:    { fontSize: 15, fontWeight: '700', color: '#FFF' },
  historyDayTime:    { fontSize: 18, fontWeight: '700', color: '#3B8EF3' },
  historyDayMetaText:{ fontSize: 11, color: '#4A5568', marginBottom: 8 },
  historyBars:       { flexDirection: 'row', gap: 8, marginBottom: 6 },
  historyBarLabel:   { fontSize: 10, marginTop: 3, fontWeight: '600' },

  // Mini bar chart
  chartTitle:  { fontSize: 11, color: '#4A5568', marginBottom: 8 },
  chartRow:    { flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 100 },
  chartBarWrap:{ alignItems: 'center', flex: 1 },
  chartBar:    { width: '80%', borderRadius: 3 },
  chartVal:    { fontSize: 9, color: '#9CA3AF', marginBottom: 3 },
  chartLabel:  { fontSize: 9, color: '#4A5568', marginTop: 3 },

  // History modal
  modalOverlay:    { flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'flex-end' },
  modalCard:       { backgroundColor: '#111827', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, maxHeight: '85%', borderTopWidth: 1, borderColor: '#1E293B' },
  modalHeader:     { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 },
  modalTitle:      { fontSize: 20, fontWeight: '700', color: '#FFF' },
  modalSub:        { fontSize: 12, color: '#4A5568', marginTop: 4 },
  modalClose:      { width: 32, height: 32, borderRadius: 16, backgroundColor: '#1E293B', alignItems: 'center', justifyContent: 'center' },
  modalCloseText:  { color: '#9CA3AF', fontSize: 14, fontWeight: '700' },
  summaryGrid:     { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  summaryGridItem: { backgroundColor: '#0D1117', borderRadius: 10, padding: 12, flex: 1, minWidth: '40%', alignItems: 'center' },
  summaryGridVal:  { fontSize: 18, fontWeight: '700', color: '#FFF' },
  summaryGridKey:  { fontSize: 10, color: '#4A5568', marginTop: 4 },
  modalSessionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#1E293B' },
  modalSessionDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  modalSessionTitle:{ fontSize: 13, fontWeight: '600', color: '#FFF' },
  modalSessionSub: { fontSize: 11, color: '#4A5568', marginTop: 2 },
  modalActions:    { flexDirection: 'row', gap: 10, marginTop: 16 },
  modalBtnShare:   { flex: 1, backgroundColor: '#3B8EF3', borderRadius: 12, padding: 13, alignItems: 'center' },
  modalBtnShareText:{ color: '#FFF', fontWeight: '700', fontSize: 14 },
  modalBtnClose:   { backgroundColor: '#1E293B', borderRadius: 12, paddingHorizontal: 20, padding: 13, alignItems: 'center' },
  modalBtnCloseText:{ color: '#9CA3AF', fontWeight: '600', fontSize: 14 },

  // Bottom nav
  bottomNav:     { flexDirection: 'row', backgroundColor: '#111827', borderTopWidth: 1, borderTopColor: '#1E293B', paddingBottom: Platform.OS === 'ios' ? 20 : 8, paddingTop: 8 },
  navItem:       { flex: 1, alignItems: 'center', position: 'relative', paddingVertical: 4 },
  navIcon:       { fontSize: 22, opacity: 0.45 },
  navLabel:      { fontSize: 10, color: '#4A5568', marginTop: 2, fontWeight: '500' },
  navLabelActive:{ color: '#3B8EF3', fontWeight: '700' },
  navIndicator:  { position: 'absolute', top: 0, width: 28, height: 2, backgroundColor: '#3B8EF3', borderRadius: 1 },
});

export default HomeScreen;
