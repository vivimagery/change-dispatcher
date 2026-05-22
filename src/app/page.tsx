"use client";

import { db } from "@/lib/db";
import { type AppSchema } from "@/instant.schema";
import { id, InstaQLEntity } from "@instantdb/react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GoogleOAuthProvider, GoogleLogin } from "@react-oauth/google";
import {
  Chart,
  LineElement,
  PointElement,
  LineController,
  LinearScale,
  CategoryScale,
  Filler,
  Tooltip,
} from "chart.js";

Chart.register(
  LineElement,
  PointElement,
  LineController,
  LinearScale,
  CategoryScale,
  Filler,
  Tooltip
);

type Change = InstaQLEntity<AppSchema, "changes">;

// ── Constants ──

const TYPE_COLORS: Record<string, string> = {
  red: "#E24B4A",
  orange: "#EF9F27",
  yellow: "#97C459",
  green: "#1D9E75",
};

const TYPE_LABELS: Record<string, string> = {
  red: "Долгий крутой подъём",
  orange: "Быстрый крутой подъём",
  yellow: "Долгий пологий подъём",
  green: "Лежачий полицейский",
};

const CHANGE_TYPE_LABELS: Record<string, string> = {
  stress: "Стресс",
  prevent: "Будет хуже",
  improve: "Хочу лучше",
};

const TYPE_SIGMA: Record<string, number> = {
  red: 3.5,
  orange: 1,
  yellow: 4,
  green: 0.4,
};

type CbesParamId =
  | "cortisol"
  | "gps"
  | "habit"
  | "failure"
  | "past"
  | "present"
  | "future";

interface CbesParam {
  id: CbesParamId;
  name: string;
  desc: string;
  group: "resistance" | "motivation";
  options: [number, string][];
}

const CBES_PARAMS: CbesParam[] = [
  {
    id: "cortisol",
    name: "Амигдала — Кортизол",
    desc: "Страх / неопределённость",
    group: "resistance",
    options: [
      [-2, "Большое и страшное"],
      [-1, "Есть неясные элементы"],
      [0, "Ясно, нет тревоги"],
    ],
  },
  {
    id: "gps",
    name: "Энторинальная кора — GPS",
    desc: "Новые места / люди / процессы",
    group: "resistance",
    options: [
      [-2, "Много нового всего"],
      [-1, "Немного новых взаимодействий"],
      [0, "Как раньше"],
    ],
  },
  {
    id: "habit",
    name: "Стриатум — Привычка",
    desc: "Новые действия для формирования",
    group: "resistance",
    options: [
      [-2, "Много новых привычек"],
      [-1, "Некоторые новые действия"],
      [0, "Без новых действий"],
    ],
  },
  {
    id: "failure",
    name: "Хабенула — Риск провала",
    desc: "Социальный / публичный риск",
    group: "resistance",
    options: [
      [-2, "Могу провалиться публично"],
      [-1, "Некоторый риск провала"],
      [0, "Уверен в успехе"],
    ],
  },
  {
    id: "past",
    name: "Гиппокамп — Прошлое",
    desc: "Опыт с подобными изменениями",
    group: "motivation",
    options: [
      [-2, "Старый способ вызывает проблемы"],
      [-1, "Делал неправильно раньше"],
      [0, "Знаю чего не делать"],
      [1, "Есть полезный опыт"],
      [2, "Прошлое даёт уверенность"],
    ],
  },
  {
    id: "present",
    name: "Серотонин — Настоящее",
    desc: "Текущее состояние / опора",
    group: "motivation",
    options: [
      [-2, "Настоящее ужасно"],
      [-1, "Некомфортно, но привычно"],
      [0, "Нейтрально"],
      [1, "Настоящее даёт силы"],
      [2, "Могу опереться на себя"],
    ],
  },
  {
    id: "future",
    name: "Дофамин — Будущее",
    desc: "Предвкушение / награда",
    group: "motivation",
    options: [
      [-2, "Много трудностей, мало награды"],
      [-1, "Больше усилий чем награды"],
      [0, "Немного интересно"],
      [1, "Интересно и ново"],
      [2, "Совпадает с личными целями"],
    ],
  },
];

const CBES_FIELD_MAP: Record<CbesParamId, keyof Change> = {
  cortisol: "cbesCortisol",
  gps: "cbesGps",
  habit: "cbesHabit",
  failure: "cbesFailure",
  past: "cbesPast",
  present: "cbesPresent",
  future: "cbesFuture",
};

function getCbesFromChange(c: Change): Record<CbesParamId, number> {
  return {
    cortisol: c.cbesCortisol ?? 0,
    gps: c.cbesGps ?? 0,
    habit: c.cbesHabit ?? 0,
    failure: c.cbesFailure ?? 0,
    past: c.cbesPast ?? 0,
    present: c.cbesPresent ?? 0,
    future: c.cbesFuture ?? 0,
  };
}

function getCBESScore(c: Change): number {
  return CBES_PARAMS.reduce(
    (sum, p) => sum + ((c[CBES_FIELD_MAP[p.id]] as number) ?? 0),
    0
  );
}

function bellCurve(
  t: number,
  center: number,
  sigma: number,
  amplitude: number
): number {
  return amplitude * Math.exp(-0.5 * ((t - center) / sigma) ** 2);
}

// Duration in months for each energy type (how long the peak effect lasts)
const TYPE_DURATION: Record<string, number> = {
  red: 12,
  orange: 3,
  yellow: 12,
  green: 1,
};

const MONTH_NAMES_RU = [
  "Янв", "Фев", "Мар", "Апр", "Май", "Июн",
  "Июл", "Авг", "Сен", "Окт", "Ноя", "Дек",
];

/** Convert a date string to fractional months since epoch (for absolute positioning) */
function dateToMonths(dateStr: string): number {
  const d = new Date(dateStr);
  return d.getFullYear() * 12 + d.getMonth() + d.getDate() / 30;
}

/** Get the absolute month position where the change starts */
function getChangeStart(c: Change): number {
  if (!c.date) return dateToMonths(new Date().toISOString());
  return dateToMonths(c.date);
}

/** The bell curve center is at start + sigma (peak of energy cost) */
function getChangeCenter(c: Change): number {
  return getChangeStart(c) + TYPE_SIGMA[c.energyType || "green"];
}

/** The approximate end of the change effect (start + full duration) */
function getChangeEnd(c: Change): number {
  return getChangeStart(c) + TYPE_DURATION[c.energyType || "green"];
}

function getAmplitude(c: Change): number {
  return -(getCBESScore(c) * 2);
}

/** Compute the adaptive timeline range from the list of changes (in absolute months) */
function getTimelineRange(changes: Change[]): { startM: number; endM: number; spanMonths: number } {
  if (changes.length === 0) {
    const now = dateToMonths(new Date().toISOString());
    return { startM: now, endM: now + 6, spanMonths: 6 };
  }
  const starts = changes.map(getChangeStart);
  const ends = changes.map(getChangeEnd);
  // 1 month padding on each side, minimum 3 month span
  const earliest = Math.min(...starts) - 1;
  const latest = Math.max(...ends) + 1;
  const spanMonths = Math.max(3, latest - earliest);
  return { startM: earliest, endM: earliest + spanMonths, spanMonths };
}

/** Format an absolute month value to "Мар '26" */
function formatMonth(absMonth: number, showYear = false): string {
  const m = ((Math.floor(absMonth) % 12) + 12) % 12;
  const y = Math.floor(absMonth / 12);
  if (showYear) return `${MONTH_NAMES_RU[m]} '${String(y).slice(2)}`;
  return MONTH_NAMES_RU[m];
}

// ── Tab type ──
type Tab = "checkin" | "tools" | "friends" | "analyze";

// ── Tools Types & Constants ──

type ToolsView = "home" | "detail" | "protocol" | "pre_score" | "exercises" | "post_score" | "summary" | "standalone";

const STRUCTURE_NAMES: Record<string, string> = {
  amygdala: "Миндалина",
  entorhinal: "Энториальная кора",
  striatum: "Стриатум",
  habenula: "Хабенула",
  all: "Все структуры",
};

const PHASE_NAMES: Record<string, string> = {
  pause: "Пауза",
  description: "Описание",
  living: "Проживание",
  analysis: "Анализ",
};

function getCbesScoreColor(total: number): string {
  if (total <= -6) return TYPE_COLORS.red;
  if (total <= -3) return TYPE_COLORS.orange;
  if (total <= 0) return TYPE_COLORS.yellow;
  return TYPE_COLORS.green;
}

interface ExerciseDef {
  type: string;
  name: string;
  phase: string;
  target: string;
  duration: string;
}

const ALL_EXERCISES: ExerciseDef[] = [
  { type: "tension_release", name: "Напряжение-расслабление", phase: "pause", target: "amygdala", duration: "~2 мин" },
  { type: "self_hug", name: "Самообъятие", phase: "pause", target: "amygdala", duration: "~1 мин" },
  { type: "firefly", name: "Светлячок", phase: "pause", target: "entorhinal", duration: "~3 мин" },
  { type: "anchoring_routine", name: "Якорная рутина", phase: "pause", target: "striatum", duration: "~2 мин" },
  { type: "stress_reaction_id", name: "Тип стресс-реакции", phase: "pause", target: "all", duration: "~1 мин" },
  { type: "affect_labeling", name: "Называние эмоции", phase: "description", target: "all", duration: "~2 мин" },
  { type: "brain_hijack_checklist", name: "Чек-лист захвата", phase: "description", target: "amygdala", duration: "~2 мин" },
  { type: "association_cluster", name: "Кластер ассоциаций", phase: "description", target: "habenula", duration: "~3 мин" },
  { type: "seagull_scream", name: "Крик чайки", phase: "living", target: "all", duration: "~2 мин" },
  { type: "emotional_wave", name: "Волна эмоции", phase: "living", target: "all", duration: "~3 мин" },
  { type: "force_field", name: "Силовое поле", phase: "analysis", target: "habenula", duration: "~5 мин" },
  { type: "inverted_immunity", name: "Иммунитет к изменениям", phase: "analysis", target: "all", duration: "~5 мин" },
  { type: "implementation_intention", name: "Намерение реализации", phase: "analysis", target: "striatum", duration: "~3 мин" },
];

const STRUCTURE_EXERCISE_TYPES: Record<string, string[]> = {
  amygdala: ["tension_release", "self_hug", "affect_labeling", "brain_hijack_checklist", "association_cluster"],
  entorhinal: ["firefly", "force_field"],
  striatum: ["anchoring_routine", "stress_reaction_id", "implementation_intention"],
  habenula: ["association_cluster", "force_field", "inverted_immunity"],
};

function getExercisesForProtocol(type: string, targets: string[]): ExerciseDef[] {
  if (type === "full_popa") return ALL_EXERCISES;
  const typeSet = new Set<string>();
  targets.forEach(t => {
    (STRUCTURE_EXERCISE_TYPES[t] || []).forEach(e => typeSet.add(e));
  });
  ALL_EXERCISES.filter(e => e.target === "all").forEach(e => typeSet.add(e.type));
  return ALL_EXERCISES.filter(e => typeSet.has(e.type));
}

// ── Auth: Login Screen ──

const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_NAME = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_NAME;

function Login() {
  const [sentEmail, setSentEmail] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [nonce] = useState(() => crypto.randomUUID());

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSending(true);
    try {
      await db.auth.sendMagicCode({ email });
      setSentEmail(email);
    } catch (err: any) {
      setError(err.body?.message || "Не удалось отправить код");
    } finally {
      setSending(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setVerifying(true);
    try {
      await db.auth.signInWithMagicCode({ email: sentEmail, code });
    } catch (err: any) {
      setCode("");
      setError(err.body?.message || "Неверный код");
      setVerifying(false);
    }
  };

  const googleButton = GOOGLE_CLIENT_ID && GOOGLE_CLIENT_NAME ? (
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
      <div className="flex justify-center">
        <GoogleLogin
          nonce={nonce}
          onError={() => setError("Не удалось войти через Google")}
          onSuccess={({ credential }) => {
            if (!credential) return;
            db.auth
              .signInWithIdToken({
                clientName: GOOGLE_CLIENT_NAME!,
                idToken: credential,
                nonce,
              })
              .catch((err: any) => {
                setError(err.body?.message || "Ошибка входа через Google");
              });
          }}
        />
      </div>
    </GoogleOAuthProvider>
  ) : null;

  return (
    <div className="flex items-center justify-center min-h-screen bg-bg px-4">
      <div className="w-full max-w-[400px]">
        <div className="text-center mb-8">
          <h1 className="text-[28px] font-bold tracking-tight mb-2">
            Change Dispatcher
          </h1>
          <p className="text-fg2 text-sm">
            Войдите, чтобы управлять изменениями
          </p>
        </div>

        {!sentEmail ? (
          <div className="space-y-4">
            {googleButton && (
              <>
                {googleButton}
                <div className="flex items-center gap-3 my-2">
                  <div className="flex-1 h-px bg-border-c" />
                  <span className="text-fg2 text-xs uppercase tracking-wide">или</span>
                  <div className="flex-1 h-px bg-border-c" />
                </div>
              </>
            )}
            <form onSubmit={handleSendCode} className="space-y-4">
              <div>
                <label className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-2 block">
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  autoFocus={!googleButton}
                  className="w-full py-3.5 px-4 rounded-xl border border-border-c bg-bg2 text-fg text-base outline-none"
                />
              </div>
              {error && (
                <div className="text-red text-sm">{error}</div>
              )}
              <button
                type="submit"
                disabled={sending}
                className="w-full p-4 rounded-[14px] border-none bg-accent text-white text-base font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {sending ? "Отправка..." : "Получить код"}
              </button>
            </form>
          </div>
        ) : (
          <form onSubmit={handleVerifyCode} className="space-y-4">
            <p className="text-fg2 text-sm text-center">
              Код отправлен на <strong className="text-fg">{sentEmail}</strong>
            </p>
            <div>
              <label className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-2 block">
                Код подтверждения
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                required
                autoFocus
                className="w-full py-3.5 px-4 rounded-xl border border-border-c bg-bg2 text-fg text-base outline-none text-center text-xl tracking-[0.3em]"
              />
            </div>
            {error && (
              <div className="text-red text-sm">{error}</div>
            )}
            <button
              type="submit"
              disabled={verifying}
              className="w-full p-4 rounded-[14px] border-none bg-accent text-white text-base font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {verifying ? "Проверка..." : "Войти"}
            </button>
            <button
              type="button"
              onClick={() => {
                setSentEmail("");
                setCode("");
                setError("");
              }}
              className="w-full p-3 rounded-[14px] border-none bg-transparent text-fg2 text-sm cursor-pointer"
            >
              Другой email
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

// ── Main App ──

export default function App() {
  const { isLoading: authLoading, user, error: authError } = db.useAuth();
  const { isLoading, error, data } = db.useQuery({
    changes: { $: { order: { createdAt: "desc" } } },
    settings: {},
  });
  const [activeTab, setActiveTab] = useState<Tab>("checkin");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  if (authLoading || isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-bg">
        <div className="text-fg2 text-lg">Загрузка...</div>
      </div>
    );
  }
  if (authError) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-bg">
        <div className="text-red p-4">Ошибка: {authError.message}</div>
      </div>
    );
  }
  if (!user) {
    return <Login />;
  }
  if (error) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-bg">
        <div className="text-red p-4">Ошибка: {error.message}</div>
      </div>
    );
  }

  const { changes, settings } = data;
  const batterySetting = settings.find((s) => s.key === "battery");
  const battery = batterySetting?.value ?? 70;

  const openAdd = () => {
    setEditingId(null);
    setShowForm(true);
  };

  const openEdit = (changeId: string) => {
    setEditingId(changeId);
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
  };

  if (showForm) {
    const editChange = editingId
      ? changes.find((c) => c.id === editingId)
      : undefined;
    return (
      <ChangeForm
        change={editChange}
        onClose={closeForm}
        userId={user.id}
      />
    );
  }

  return (
    <>
      <div className="max-w-[480px] mx-auto px-4 pb-20 min-h-screen">
        {activeTab === "checkin" && (
          <CheckInScreen
            changes={changes}
            onAdd={openAdd}
            onEdit={openEdit}
            userEmail={user.email ?? ""}
          />
        )}
        {activeTab === "tools" && <ToolsScreen userId={user.id} />}
        {activeTab === "friends" && <PlaceholderScreen title="Друзья" icon="&#9825;" sub="Поддержка и обмен опытом" />}
        {activeTab === "analyze" && (
          <AnalyzeScreen
            changes={changes}
            battery={battery}
            batterySettingId={batterySetting?.id}
            userId={user.id}
          />
        )}
      </div>
      <BottomNav active={activeTab} onNavigate={setActiveTab} />
    </>
  );
}

// ── Check-In Screen ──

function CheckInScreen({
  changes,
  onAdd,
  onEdit,
  userEmail,
}: {
  changes: Change[];
  onAdd: () => void;
  onEdit: (id: string) => void;
  userEmail: string;
}) {
  return (
    <>
      <div className="py-4 flex items-center justify-between">
        <h1 className="text-[28px] font-bold tracking-tight">
          Change Dispatcher
        </h1>
        <button
          onClick={() => db.auth.signOut()}
          className="text-fg2 text-xs border border-border-c rounded-lg px-3 py-1.5 bg-transparent cursor-pointer hover:opacity-70 transition-opacity"
          title={userEmail}
        >
          Выйти
        </button>
      </div>

      <div className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-3 mt-6">
        Мои изменения
      </div>

      {changes.length === 0 ? (
        <div className="text-center py-10">
          <div className="text-[40px] opacity-20 mb-3">~</div>
          <div className="text-fg2 text-sm">Пока нет изменений</div>
          <div className="text-fg2 text-[13px] opacity-60">
            Нажмите кнопку ниже, чтобы добавить
          </div>
        </div>
      ) : (
        <div>
          {changes.map((c) => (
            <ChangeCard key={c.id} change={c} onClick={() => onEdit(c.id)} />
          ))}
        </div>
      )}

      <button
        onClick={onAdd}
        className="w-full p-4 rounded-2xl border-2 border-dashed border-border-c text-accent text-[15px] font-semibold flex items-center justify-center gap-2 mt-3 hover:bg-accent-light transition-colors bg-transparent cursor-pointer"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        >
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
        Добавить изменение
      </button>
    </>
  );
}

// ── Analyze Screen ──

function AnalyzeScreen({
  changes,
  battery,
  batterySettingId,
  userId,
}: {
  changes: Change[];
  battery: number;
  batterySettingId?: string;
  userId: string;
}) {
  return (
    <>
      <div className="py-4 flex items-center gap-3">
        <h1 className="text-[28px] font-bold tracking-tight">Анализ</h1>
      </div>

      {changes.length === 0 ? (
        <div className="text-center py-10">
          <div className="text-[40px] opacity-20 mb-3">&#9783;</div>
          <div className="text-fg2 text-sm">Нет данных для анализа</div>
          <div className="text-fg2 text-[13px] opacity-60">
            Добавьте изменения на вкладке Check in
          </div>
        </div>
      ) : (
        <DispatcherSection
          changes={changes}
          battery={battery}
          batterySettingId={batterySettingId}
          userId={userId}
        />
      )}
    </>
  );
}

// ── Change Card ──

function ChangeCard({
  change,
  onClick,
}: {
  change: Change;
  onClick: () => void;
}) {
  const score = getCBESScore(change);
  const scored =
    CBES_PARAMS.every((p) => (change[CBES_FIELD_MAP[p.id]] as number) !== 0) ||
    CBES_PARAMS.some((p) => (change[CBES_FIELD_MAP[p.id]] as number) !== 0);
  const typeLabel = CHANGE_TYPE_LABELS[change.changeType] || "";
  const dateStr = change.date
    ? new Date(change.date).toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

  return (
    <div
      onClick={onClick}
      className="bg-card border border-border-c rounded-2xl p-4 mb-2.5 flex items-center gap-3 cursor-pointer transition-transform active:scale-[0.98]"
    >
      <div
        className="w-2.5 h-2.5 rounded-full shrink-0"
        style={{ background: TYPE_COLORS[change.energyType || "green"] }}
      />
      <div className="flex-1 min-w-0">
        <div className="text-[15px] font-semibold truncate">{change.name}</div>
        <div className="text-fg2 text-xs mt-0.5">
          {typeLabel}
          {dateStr ? ` \u00b7 ${dateStr}` : ""}
          {scored ? ` \u00b7 CBES ${score}` : ""}
        </div>
      </div>
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="var(--fg2)"
        strokeWidth="2"
        strokeLinecap="round"
      >
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </div>
  );
}

// ── Dispatcher Section ──

function DispatcherSection({
  changes,
  battery,
  batterySettingId,
  userId,
}: {
  changes: Change[];
  battery: number;
  batterySettingId?: string;
  userId: string;
}) {
  const pendingIdRef = useRef<string | null>(null);
  const updateBattery = useCallback(
    (val: number) => {
      if (batterySettingId) {
        db.transact(
          db.tx.settings[batterySettingId].update({ value: val })
        );
      } else {
        if (!pendingIdRef.current) {
          pendingIdRef.current = id();
        }
        db.transact(
          db.tx.settings[pendingIdRef.current]
            .update({ key: "battery", value: val })
            .link({ owner: userId })
        );
      }
    },
    [batterySettingId, userId]
  );

  const batteryColor =
    battery > 50
      ? TYPE_COLORS.green
      : battery > 25
        ? TYPE_COLORS.orange
        : TYPE_COLORS.red;
  const available = Math.max(0, battery - 30);

  return (
    <div className="mt-7">
      <div className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-3">
        Dispatcher
      </div>

      {/* Battery */}
      <div className="bg-card border border-border-c rounded-[14px] p-4 mb-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div>
            <div className="text-fg2 text-[11px] mb-1">Батарея энергии</div>
            <div className="flex items-center gap-2">
              <div className="relative inline-block w-[52px] h-6 border-2 border-fg rounded">
                <div
                  className="h-full rounded-sm transition-all"
                  style={{ width: `${battery}%`, background: batteryColor }}
                />
                <div
                  className="absolute -right-[5px] top-[5px] w-[3px] h-3 bg-fg"
                  style={{ borderRadius: "0 2px 2px 0" }}
                />
              </div>
              <span className="text-sm font-semibold">{battery}%</span>
            </div>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            value={battery}
            onChange={(e) => updateBattery(parseInt(e.target.value))}
            className="flex-1 min-w-[80px]"
          />
          <div className="text-fg2 text-xs">
            Доступно:{" "}
            <span className="font-semibold">{available}%</span>
          </div>
        </div>
      </div>

      {/* Chart */}
      <DispatcherChart changes={changes} battery={battery} />

      {/* Stats */}
      <DispatcherStats changes={changes} battery={battery} />
    </div>
  );
}

// ── Dispatcher Chart ──

function DispatcherChart({
  changes,
  battery,
}: {
  changes: Change[];
  battery: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<Chart | null>(null);

  const chartData = useMemo(() => {
    const { startM, spanMonths } = getTimelineRange(changes);
    const steps = 200;

    // Labels for each data point (used in tooltips)
    const labels: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const absMonth = startM + (i / steps) * spanMonths;
      labels.push(formatMonth(absMonth, true));
    }

    // Build tick positions at each whole-month boundary
    const monthTicks: { index: number; label: string }[] = [];
    const firstWholeMonth = Math.ceil(startM);
    const lastWholeMonth = Math.floor(startM + spanMonths);
    for (let m = firstWholeMonth; m <= lastWholeMonth; m++) {
      const idx = Math.round(((m - startM) / spanMonths) * steps);
      if (idx >= 0 && idx <= steps) {
        const mIdx = ((m % 12) + 12) % 12;
        const isJanOrFirst = m === firstWholeMonth || mIdx === 0;
        monthTicks.push({
          index: idx,
          label: isJanOrFirst
            ? formatMonth(m, true)
            : MONTH_NAMES_RU[mIdx],
        });
      }
    }

    const datasets: any[] = [];
    const cumulative = new Array(steps + 1).fill(0);

    changes.forEach((c) => {
      const center = getChangeCenter(c);
      const sigma = TYPE_SIGMA[c.energyType || "green"];
      const amp = getAmplitude(c);
      const givesEnergy = amp < 0;
      const data: number[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = startM + (i / steps) * spanMonths;
        const v = bellCurve(t, center, sigma, amp);
        data.push(v);
        cumulative[i] += v;
      }
      datasets.push({
        label: c.name,
        data,
        borderColor: givesEnergy
          ? TYPE_COLORS.green
          : TYPE_COLORS[c.energyType || "green"],
        backgroundColor: givesEnergy
          ? TYPE_COLORS.green + "25"
          : TYPE_COLORS[c.energyType || "green"] + "20",
        fill: { target: "origin" },
        borderWidth: 1.5,
        borderDash: givesEnergy ? [4, 3] : [],
        pointRadius: 0,
        tension: 0.4,
      });
    });

    const fgColor =
      typeof window !== "undefined"
        ? getComputedStyle(document.documentElement)
            .getPropertyValue("--fg")
            .trim()
        : "#1a1a2e";

    datasets.push({
      label: "Общая нагрузка",
      data: [...cumulative],
      borderColor: fgColor,
      borderWidth: 2.5,
      pointRadius: 0,
      fill: false,
      tension: 0.4,
    });

    const threshold = Math.max(0, battery - 30);
    datasets.push({
      label: "Порог выгорания",
      data: new Array(steps + 1).fill(threshold),
      borderColor: "#E24B4A",
      borderWidth: 1.5,
      borderDash: [6, 4],
      pointRadius: 0,
      fill: false,
    });

    const dangerData = cumulative.map((v: number) =>
      v > threshold ? v : null
    );
    datasets.push({
      label: "Зона опасности",
      data: dangerData,
      borderColor: "transparent",
      backgroundColor: "rgba(226,75,74,0.15)",
      fill: { target: { value: threshold } },
      pointRadius: 0,
      spanGaps: false,
    });

    return { labels, datasets, steps, monthTicks, startM, spanMonths };
  }, [changes, battery]);

  useEffect(() => {
    if (!canvasRef.current) return;
    const ctx = canvasRef.current.getContext("2d");
    if (!ctx) return;

    if (chartRef.current) chartRef.current.destroy();

    const steps = chartData.steps;
    const tickSet = new Set(chartData.monthTicks.map((t) => t.index));
    const tickLabels = new Map(chartData.monthTicks.map((t) => [t.index, t.label]));
    chartRef.current = new Chart(ctx, {
      type: "line",
      data: { labels: chartData.labels, datasets: chartData.datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "nearest", intersect: false },
        scales: {
          x: {
            ticks: {
              callback: (_val, i) =>
                tickSet.has(i) ? tickLabels.get(i)! : "",
              maxTicksLimit: 15,
              maxRotation: 45,
              minRotation: 0,
              font: { size: 10 },
            },
            grid: { display: false },
          },
          y: {
            title: { display: true, text: "Затраты \u2191    \u2193 Даёт энергию" },
            grid: {
              color: (ctx) =>
                ctx.tick.value === 0
                  ? "rgba(128,128,128,0.4)"
                  : "rgba(128,128,128,0.1)",
              lineWidth: (ctx) => (ctx.tick.value === 0 ? 2 : 1),
            },
            ticks: {
              callback: (val) => {
                const v = val as number;
                if (v === 0) return "0";
                return (v > 0 ? "+" : "") + v.toFixed(0) + "%";
              },
            },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => items[0].label,
              label: (item) => {
                const v = item.raw as number | null;
                if (v == null) return "";
                if (v > 0)
                  return item.dataset.label + ": затраты " + v.toFixed(1) + "%";
                if (v < 0)
                  return (
                    item.dataset.label +
                    ": даёт " +
                    Math.abs(v).toFixed(1) +
                    "%"
                  );
                return item.dataset.label + ": 0%";
              },
            },
          },
        },
      },
    });

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [chartData]);

  return (
    <div className="bg-card border border-border-c rounded-[14px] p-3 mb-3">
      <div style={{ height: 280 }}>
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
}

// ── Dispatcher Stats ──

function DispatcherStats({
  changes,
  battery,
}: {
  changes: Change[];
  battery: number;
}) {
  const stats = useMemo(() => {
    const { startM, spanMonths } = getTimelineRange(changes);
    const steps = 200;
    const cumulative = new Array(steps + 1).fill(0);

    changes.forEach((c) => {
      const center = getChangeCenter(c);
      const sigma = TYPE_SIGMA[c.energyType || "green"];
      const amp = getAmplitude(c);
      for (let i = 0; i <= steps; i++) {
        const t = startM + (i / steps) * spanMonths;
        cumulative[i] += bellCurve(t, center, sigma, amp);
      }
    });

    const threshold = Math.max(0, battery - 30);
    const peakLoad = Math.max(0, ...cumulative);
    const peakIdx = cumulative.indexOf(peakLoad);

    let peakMonth = "\u2014";
    if (peakLoad > 0) {
      const absMonth = startM + (peakIdx / steps) * spanMonths;
      peakMonth = formatMonth(absMonth, true);
    }

    const overloadMonths = new Set<number>();
    cumulative.forEach((v: number, i: number) => {
      if (v > threshold) {
        overloadMonths.add(Math.floor(startM + (i / steps) * spanMonths));
      }
    });

    return {
      total: changes.length,
      peak: peakLoad.toFixed(1) + "%",
      peakMonth,
      overload: overloadMonths.size,
      isPeakDanger: peakLoad > threshold,
    };
  }, [changes, battery]);

  return (
    <div className="grid grid-cols-2 gap-2 mb-4">
      <StatCard label="Всего изменений" value={stats.total.toString()} />
      <StatCard
        label="Пиковая нагрузка"
        value={stats.peak}
        danger={stats.isPeakDanger}
      />
      <StatCard label="Пиковый месяц" value={stats.peakMonth} />
      <StatCard
        label="Месяцев перегрузки"
        value={stats.overload.toString()}
        danger={stats.overload > 0}
      />
    </div>
  );
}

function StatCard({
  label,
  value,
  danger,
}: {
  label: string;
  value: string;
  danger?: boolean;
}) {
  return (
    <div className="bg-card border border-border-c rounded-xl p-3 text-center">
      <div className="text-fg2 text-[11px]">{label}</div>
      <div
        className="text-xl font-bold mt-0.5"
        style={danger ? { color: TYPE_COLORS.red } : undefined}
      >
        {value}
      </div>
    </div>
  );
}

// ── Change Form ──

function ChangeForm({
  change,
  onClose,
  userId,
}: {
  change?: Change;
  onClose: () => void;
  userId: string;
}) {
  const [name, setName] = useState(change?.name ?? "");
  const [changeType, setChangeType] = useState(change?.changeType ?? "");
  const [energyType, setEnergyType] = useState(change?.energyType ?? "");
  const [date, setDate] = useState(
    change?.date ?? new Date().toISOString().split("T")[0]
  );
  const [cbes, setCbes] = useState<Record<CbesParamId, number>>(() =>
    change
      ? getCbesFromChange(change)
      : { cortisol: 0, gps: 0, habit: 0, failure: 0, past: 0, present: 0, future: 0 }
  );
  const [nameError, setNameError] = useState(false);

  const setCbesParam = (paramId: CbesParamId, val: number) => {
    setCbes((prev) => ({ ...prev, [paramId]: val }));
  };

  const resistance = CBES_PARAMS.filter((p) => p.group === "resistance").reduce(
    (s, p) => s + cbes[p.id],
    0
  );
  const motivation = CBES_PARAMS.filter((p) => p.group === "motivation").reduce(
    (s, p) => s + cbes[p.id],
    0
  );
  const cbesScore = resistance + motivation;
  const cbesPct = Math.max(0, Math.min(100, ((cbesScore + 14) / 20) * 100));
  const cbesColor =
    cbesScore <= -8
      ? TYPE_COLORS.red
      : cbesScore <= -4
        ? TYPE_COLORS.orange
        : cbesScore <= 0
          ? TYPE_COLORS.yellow
          : TYPE_COLORS.green;

  const save = () => {
    if (!name.trim()) {
      setNameError(true);
      return;
    }

    const cbesFields = {
      cbesCortisol: cbes.cortisol,
      cbesGps: cbes.gps,
      cbesHabit: cbes.habit,
      cbesFailure: cbes.failure,
      cbesPast: cbes.past,
      cbesPresent: cbes.present,
      cbesFuture: cbes.future,
    };

    if (change) {
      db.transact(
        db.tx.changes[change.id].update({
          name: name.trim(),
          changeType,
          energyType: energyType || "green",
          date,
          ...cbesFields,
        })
      );
    } else {
      db.transact(
        db.tx.changes[id()]
          .update({
            name: name.trim(),
            changeType,
            energyType: energyType || "green",
            date,
            ...cbesFields,
            createdAt: Date.now(),
          })
          .link({ owner: userId })
      );
    }
    onClose();
  };

  const deleteChange = () => {
    if (change) {
      db.transact(db.tx.changes[change.id].delete());
      onClose();
    }
  };

  return (
    <div className="max-w-[480px] mx-auto px-4 pb-20 min-h-screen bg-bg">
      {/* Header */}
      <div className="py-4 flex items-center gap-3">
        <button
          onClick={onClose}
          className="w-9 h-9 rounded-full bg-bg2 border-none text-fg flex items-center justify-center cursor-pointer shrink-0 hover:opacity-70"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <h1 className="text-[28px] font-bold tracking-tight">
          {change ? "Редактировать" : "Новое изменение"}
        </h1>
      </div>

      {/* Name */}
      <div className="mb-5">
        <label className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-2 block">
          Название
        </label>
        <input
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameError(false);
          }}
          placeholder="Например: Новая работа"
          className="w-full py-3.5 px-4 rounded-xl border bg-bg2 text-fg text-base outline-none transition-colors"
          style={{ borderColor: nameError ? TYPE_COLORS.red : "var(--border)" }}
        />
      </div>

      {/* Change Type */}
      <div className="mb-5">
        <label className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-2 block">
          Тип изменения
        </label>
        {[
          {
            value: "stress",
            title: "Стресс, хочу чтобы не было",
            desc: "Изменение вызвано стрессом, хочу от него избавиться",
          },
          {
            value: "prevent",
            title: "Будет хуже если не",
            desc: "Если не сделать, ситуация ухудшится",
          },
          {
            value: "improve",
            title: "Хочу лучше",
            desc: "Стремлюсь к улучшению, рост и развитие",
          },
        ].map((opt) => (
          <label
            key={opt.value}
            className="option-card block py-3.5 px-4 rounded-xl border-[1.5px] mb-2 cursor-pointer transition-all"
            style={{
              borderColor:
                changeType === opt.value ? "var(--accent)" : "var(--border)",
              background:
                changeType === opt.value
                  ? "var(--accent-light)"
                  : "var(--card)",
            }}
          >
            <input
              type="radio"
              name="change-type"
              value={opt.value}
              checked={changeType === opt.value}
              onChange={() => setChangeType(opt.value)}
            />
            <div className="text-[15px] font-medium">{opt.title}</div>
            <div className="text-xs text-fg2 mt-0.5">{opt.desc}</div>
          </label>
        ))}
      </div>

      {/* Energy Type */}
      <div className="mb-5">
        <label className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-2 block">
          Энергоёмкость изменения
        </label>
        {(
          [
            {
              value: "red",
              title: "Долгий крутой подъём",
              desc: "~12 месяцев, высокая энергозатратность",
            },
            {
              value: "orange",
              title: "Быстрый крутой подъём",
              desc: "~3 месяца, интенсивно",
            },
            {
              value: "yellow",
              title: "Долгий пологий подъём",
              desc: "~12 месяцев, умеренная нагрузка",
            },
            {
              value: "green",
              title: "Лежачий полицейский",
              desc: "~1 месяц, быстро проходит",
            },
          ] as const
        ).map((opt) => (
          <label
            key={opt.value}
            className="option-card block py-3.5 px-4 rounded-xl border-[1.5px] mb-2 cursor-pointer transition-all"
            style={{
              borderColor:
                energyType === opt.value ? "var(--accent)" : "var(--border)",
              background:
                energyType === opt.value
                  ? "var(--accent-light)"
                  : "var(--card)",
            }}
          >
            <input
              type="radio"
              name="energy-type"
              value={opt.value}
              checked={energyType === opt.value}
              onChange={() => setEnergyType(opt.value)}
            />
            <div className="flex items-center gap-2">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ background: TYPE_COLORS[opt.value] }}
              />
              <div>
                <div className="text-[15px] font-medium">{opt.title}</div>
                <div className="text-xs text-fg2 mt-0.5">{opt.desc}</div>
              </div>
            </div>
          </label>
        ))}
      </div>

      {/* Date */}
      <div className="mb-5">
        <label className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-2 block">
          Когда произошло изменение
        </label>
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="w-full py-3.5 px-4 rounded-xl border border-border-c bg-bg2 text-fg text-base outline-none"
        />
      </div>

      {/* CBES Assessment */}
      <div className="mb-5">
        <label className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-2 block">
          Оценка по шкале CBES
        </label>
        <div className="text-fg2 text-[13px] mb-4">
          Оцените как это изменение влияет на вас по каждому параметру
        </div>

        {(
          [
            { key: "resistance" as const, label: "Сопротивление", color: "#E24B4A" },
            { key: "motivation" as const, label: "Мотивация", color: "#1D9E75" },
          ] as const
        ).map((group) => (
          <div key={group.key} className="mb-5">
            <div className="text-sm font-semibold mb-3 flex items-center gap-1.5">
              <span
                className="w-2 h-2 rounded-full inline-block"
                style={{ background: group.color }}
              />
              {group.label}
            </div>
            {CBES_PARAMS.filter((p) => p.group === group.key).map((param) => (
              <div key={param.id} className="mb-6">
                <div className="flex justify-between text-sm font-medium mb-1.5">
                  <span>{param.name}</span>
                </div>
                <div className="text-xs text-fg2 mb-2">{param.desc}</div>
                <div className="flex flex-col gap-1">
                  {param.options.map(([val, label]) => (
                    <label
                      key={val}
                      className="flex items-center gap-2.5 py-2.5 px-3 rounded-[10px] cursor-pointer text-sm transition-colors"
                      style={{
                        background:
                          cbes[param.id] === val
                            ? "var(--accent-light)"
                            : undefined,
                      }}
                    >
                      <input
                        type="radio"
                        name={`cbes-${param.id}`}
                        value={val}
                        checked={cbes[param.id] === val}
                        onChange={() => setCbesParam(param.id, val)}
                        className="w-[18px] h-[18px]"
                        style={{ accentColor: "var(--accent)" }}
                      />
                      <span>
                        {val > 0 ? "+" : ""}
                        {val}: {label}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ))}

        {/* CBES Summary */}
        <div className="bg-card border border-border-c rounded-xl p-4 mt-4">
          <div className="flex justify-between items-center">
            <div>
              <div className="text-fg2 text-xs">Сопротивление</div>
              <div className="text-lg font-bold">{resistance}</div>
            </div>
            <div>
              <div className="text-fg2 text-xs">Мотивация</div>
              <div className="text-lg font-bold">{motivation}</div>
            </div>
            <div>
              <div className="text-fg2 text-xs">CBES</div>
              <div className="text-lg font-bold">{cbesScore}</div>
            </div>
            <div
              className="w-3 h-3 rounded-full"
              style={{ background: cbesColor }}
            />
          </div>
          <div className="h-2 rounded bg-bg2 overflow-hidden mt-3">
            <div
              className="h-full rounded transition-all"
              style={{ width: `${cbesPct}%`, background: cbesColor }}
            />
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="pb-6">
        <button
          onClick={save}
          className="w-full p-4 rounded-[14px] border-none bg-accent text-white text-base font-semibold cursor-pointer transition-opacity hover:opacity-90"
        >
          {change ? "Обновить" : "Сохранить"}
        </button>
        {change && (
          <button
            onClick={deleteChange}
            className="w-full p-3.5 rounded-[14px] border-none bg-transparent text-red text-[15px] font-medium cursor-pointer mt-2"
          >
            Удалить изменение
          </button>
        )}
      </div>
    </div>
  );
}

// ── Tools Screen ──

function ToolsScreen({ userId }: { userId: string }) {
  const { data } = db.useQuery({
    changes: {
      $: { order: { createdAt: "desc" } },
      snapshots: { $: { order: { scoredAt: "asc" } } },
      sessions: {
        $: { order: { startedAt: "desc" } },
        snapshots: { $: { order: { scoredAt: "asc" } } },
      },
    },
  });

  const [view, setView] = useState<ToolsView>("home");
  const [changeId, setChangeId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionProtocol, setSessionProtocol] = useState("full_popa");
  const [sessionTargets, setSessionTargets] = useState<string[]>([]);
  const [sessionExercises, setSessionExercises] = useState<ExerciseDef[]>([]);
  const [exerciseIndex, setExerciseIndex] = useState(0);
  const [preScores, setPreScores] = useState<Record<CbesParamId, number> | null>(null);
  const [postScores, setPostScores] = useState<Record<CbesParamId, number> | null>(null);

  if (!data) return <div className="py-10 text-center text-fg2">Загрузка...</div>;

  const changes = data.changes as any[];
  const selectedChange = changeId ? changes.find((c: any) => c.id === changeId) : null;

  const goHome = () => {
    setView("home");
    setChangeId(null);
    setSessionId(null);
    setPreScores(null);
    setPostScores(null);
  };

  const goDetail = (cId: string) => {
    setChangeId(cId);
    setView("detail");
  };

  const startSession = (protocol: string, targets: string[]) => {
    setSessionProtocol(protocol);
    setSessionTargets(targets);
    setSessionExercises(getExercisesForProtocol(protocol, targets));
    setView("pre_score");
  };

  const handlePreScoreDone = (scores: Record<CbesParamId, number>) => {
    if (!changeId) return;
    const newSessionId = id();
    const newSnapshotId = id();
    const against = scores.cortisol + scores.gps + scores.habit + scores.failure;
    const forT = scores.past + scores.present + scores.future;

    db.transact([
      db.tx.protocolSessions[newSessionId]
        .update({
          startedAt: Date.now(),
          completedAt: 0,
          status: "in_progress",
          protocolType: sessionProtocol,
          targetStructures: JSON.stringify(sessionTargets),
          notes: "",
        })
        .link({ change: changeId }),
      db.tx.cbesSnapshots[newSnapshotId]
        .update({
          phase: "pre_session",
          scoredAt: Date.now(),
          amygdala: scores.cortisol,
          entorhinal: scores.gps,
          striatum: scores.habit,
          habenula: scores.failure,
          againstTotal: against,
          past: scores.past,
          present: scores.present,
          future: scores.future,
          forTotal: forT,
          total: against + forT,
        })
        .link({ change: changeId, session: newSessionId }),
    ]);

    setSessionId(newSessionId);
    setPreScores(scores);
    setExerciseIndex(0);
    setView("exercises");
  };

  const handleExerciseComplete = (exerciseType: string, exerciseData: any, skipped: boolean) => {
    if (!sessionId) return;
    const ex = ALL_EXERCISES.find(e => e.type === exerciseType);
    db.transact(
      db.tx.exerciseLogs[id()]
        .update({
          exerciseType,
          targetStructure: ex?.target || "all",
          popaPhase: ex?.phase || "",
          startedAt: Date.now(),
          completedAt: Date.now(),
          durationSeconds: 0,
          skipped: skipped ? 1 : 0,
          userInput: JSON.stringify(exerciseData || {}),
        })
        .link({ session: sessionId })
    );
  };

  const handleExerciseNext = () => {
    if (exerciseIndex + 1 >= sessionExercises.length) {
      setView("post_score");
    } else {
      setExerciseIndex(i => i + 1);
    }
  };

  const handlePostScoreDone = (scores: Record<CbesParamId, number>) => {
    if (!changeId || !sessionId) return;
    const against = scores.cortisol + scores.gps + scores.habit + scores.failure;
    const forT = scores.past + scores.present + scores.future;

    db.transact([
      db.tx.cbesSnapshots[id()]
        .update({
          phase: "post_session",
          scoredAt: Date.now(),
          amygdala: scores.cortisol,
          entorhinal: scores.gps,
          striatum: scores.habit,
          habenula: scores.failure,
          againstTotal: against,
          past: scores.past,
          present: scores.present,
          future: scores.future,
          forTotal: forT,
          total: against + forT,
        })
        .link({ change: changeId, session: sessionId }),
      db.tx.protocolSessions[sessionId].update({
        completedAt: Date.now(),
        status: "completed",
      }),
    ]);

    setPostScores(scores);
    setView("summary");
  };

  const handleStandaloneDone = (scores: Record<CbesParamId, number>) => {
    if (!changeId) return;
    const against = scores.cortisol + scores.gps + scores.habit + scores.failure;
    const forT = scores.past + scores.present + scores.future;

    db.transact(
      db.tx.cbesSnapshots[id()]
        .update({
          phase: "standalone",
          scoredAt: Date.now(),
          amygdala: scores.cortisol,
          entorhinal: scores.gps,
          striatum: scores.habit,
          habenula: scores.failure,
          againstTotal: against,
          past: scores.past,
          present: scores.present,
          future: scores.future,
          forTotal: forT,
          total: against + forT,
        })
        .link({ change: changeId })
    );

    setView("detail");
  };

  switch (view) {
    case "home":
      return (
        <>
          <div className="py-4">
            <h1 className="text-[28px] font-bold tracking-tight">Инструменты</h1>
          </div>
          <ToolsHome changes={changes} onSelect={goDetail} />
        </>
      );
    case "detail":
      if (!selectedChange) { goHome(); return null; }
      return (
        <ToolsChangeDetail
          change={selectedChange}
          onBack={goHome}
          onStartSession={() => setView("protocol")}
          onRescore={() => setView("standalone")}
        />
      );
    case "protocol":
      if (!selectedChange) { goHome(); return null; }
      return (
        <ToolsProtocolSelect
          change={selectedChange}
          onBack={() => setView("detail")}
          onStart={startSession}
        />
      );
    case "pre_score":
      return (
        <ToolsCbesScoring
          title="Оценка перед сессией"
          onBack={() => setView("protocol")}
          onDone={handlePreScoreDone}
        />
      );
    case "exercises":
      if (!sessionExercises.length) { goHome(); return null; }
      return (
        <ToolsExerciseFlow
          exercises={sessionExercises}
          currentIndex={exerciseIndex}
          onExerciseComplete={handleExerciseComplete}
          onNext={handleExerciseNext}
          onAbandon={() => {
            if (sessionId) {
              db.transact(
                db.tx.protocolSessions[sessionId].update({
                  status: "abandoned",
                  completedAt: Date.now(),
                })
              );
            }
            setView("detail");
          }}
        />
      );
    case "post_score":
      return (
        <ToolsCbesScoring
          title="Оценка после сессии"
          onBack={() => {}}
          onDone={handlePostScoreDone}
        />
      );
    case "summary":
      if (!preScores || !postScores) { setView("detail"); return null; }
      return (
        <ToolsSessionSummary
          preScores={preScores}
          postScores={postScores}
          onClose={() => setView("detail")}
        />
      );
    case "standalone":
      return (
        <ToolsCbesScoring
          title="Пересчёт CBES"
          onBack={() => setView("detail")}
          onDone={handleStandaloneDone}
        />
      );
    default:
      return null;
  }
}

// ── Tools Home ──

function ToolsHome({ changes, onSelect }: { changes: any[]; onSelect: (id: string) => void }) {
  if (changes.length === 0) {
    return (
      <div className="text-center py-10">
        <div className="text-[40px] opacity-20 mb-3">~</div>
        <div className="text-fg2 text-sm">Нет изменений</div>
        <div className="text-fg2 text-[13px] opacity-60">Добавьте изменения на вкладке Check in</div>
      </div>
    );
  }

  return (
    <div>
      <div className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-3 mt-2">Ваши изменения</div>
      {changes.map((c: any) => {
        const score = getCBESScore(c);
        const color = getCbesScoreColor(score);
        const sessions = c.sessions || [];
        const completedSessions = sessions.filter((s: any) => s.status === "completed");
        const lastSession = completedSessions[0];
        const lastDate = lastSession
          ? new Date(lastSession.startedAt).toLocaleDateString("ru-RU", { day: "numeric", month: "short" })
          : null;
        const sessionCount = completedSessions.length;

        return (
          <div
            key={c.id}
            onClick={() => onSelect(c.id)}
            className="bg-card border border-border-c rounded-2xl p-4 mb-2.5 flex items-center gap-3 cursor-pointer transition-transform active:scale-[0.98]"
          >
            <div className="w-3 h-3 rounded-full shrink-0" style={{ background: color }} />
            <div className="flex-1 min-w-0">
              <div className="text-[15px] font-semibold truncate">{c.name}</div>
              <div className="text-fg2 text-xs mt-0.5">
                {CHANGE_TYPE_LABELS[c.changeType] || ""} · CBES {score}
                {sessionCount > 0 && ` · ${sessionCount} сесси${sessionCount === 1 ? "я" : sessionCount < 5 ? "и" : "й"}`}
                {lastDate && ` · ${lastDate}`}
              </div>
            </div>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--fg2)" strokeWidth="2" strokeLinecap="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </div>
        );
      })}
    </div>
  );
}

// ── Tools Change Detail ──

function ToolsChangeDetail({
  change,
  onBack,
  onStartSession,
  onRescore,
}: {
  change: any;
  onBack: () => void;
  onStartSession: () => void;
  onRescore: () => void;
}) {
  const snapshots = (change.snapshots || []) as any[];
  const sessions = (change.sessions || []) as any[];
  const latestSnapshot = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;
  const firstSnapshot = snapshots.length > 0 ? snapshots[0] : null;

  const currentAmygdala = latestSnapshot?.amygdala ?? (change.cbesCortisol ?? 0);
  const currentEntorhinal = latestSnapshot?.entorhinal ?? (change.cbesGps ?? 0);
  const currentStriatum = latestSnapshot?.striatum ?? (change.cbesHabit ?? 0);
  const currentHabenula = latestSnapshot?.habenula ?? (change.cbesFailure ?? 0);
  const currentPast = latestSnapshot?.past ?? (change.cbesPast ?? 0);
  const currentPresent = latestSnapshot?.present ?? (change.cbesPresent ?? 0);
  const currentFuture = latestSnapshot?.future ?? (change.cbesFuture ?? 0);

  const againstTotal = currentAmygdala + currentEntorhinal + currentStriatum + currentHabenula;
  const forTotal = currentPast + currentPresent + currentFuture;
  const displayScore = latestSnapshot?.total ?? getCBESScore(change);
  const displayColor = getCbesScoreColor(displayScore);
  const energyPct = Math.abs(displayScore) * 2;

  const structures = [
    { name: "Миндалина", value: currentAmygdala, delta: firstSnapshot ? currentAmygdala - firstSnapshot.amygdala : 0 },
    { name: "Энториальная кора", value: currentEntorhinal, delta: firstSnapshot ? currentEntorhinal - firstSnapshot.entorhinal : 0 },
    { name: "Стриатум", value: currentStriatum, delta: firstSnapshot ? currentStriatum - firstSnapshot.striatum : 0 },
    { name: "Хабенула", value: currentHabenula, delta: firstSnapshot ? currentHabenula - firstSnapshot.habenula : 0 },
  ];
  const motivations = [
    { name: "Прошлое", value: currentPast, delta: firstSnapshot ? currentPast - firstSnapshot.past : 0 },
    { name: "Настоящее", value: currentPresent, delta: firstSnapshot ? currentPresent - firstSnapshot.present : 0 },
    { name: "Будущее", value: currentFuture, delta: firstSnapshot ? currentFuture - firstSnapshot.future : 0 },
  ];

  return (
    <div>
      <div className="py-4 flex items-center gap-3">
        <button onClick={onBack} className="w-9 h-9 rounded-full bg-bg2 border-none text-fg flex items-center justify-center cursor-pointer shrink-0 hover:opacity-70">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <h1 className="text-[28px] font-bold tracking-tight truncate">{change.name}</h1>
      </div>

      <div className="bg-card border border-border-c rounded-2xl p-4 mb-3">
        <div className="flex items-center justify-between mb-2">
          <div className="text-fg2 text-xs">Текущий CBES</div>
          <div className="text-2xl font-bold" style={{ color: displayColor }}>{displayScore}</div>
        </div>
        <div className="flex gap-4 text-sm">
          <div><span className="text-fg2">Против:</span> <span className="font-semibold">{againstTotal}</span></div>
          <div><span className="text-fg2">За:</span> <span className="font-semibold">{forTotal > 0 ? "+" : ""}{forTotal}</span></div>
        </div>
        <div className="text-fg2 text-xs mt-1">Энергозатраты: ~{energyPct}%</div>
      </div>

      <div className="bg-card border border-border-c rounded-2xl p-4 mb-3">
        <div className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-3">Структуры</div>
        <div className="text-[11px] text-fg2 mb-2 flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full inline-block" style={{ background: TYPE_COLORS.red }} />
          Система против
        </div>
        {structures.map(s => (
          <div key={s.name} className="flex items-center justify-between py-1.5 text-sm">
            <span>{s.name}</span>
            <span>
              <span className="font-semibold">{s.value}</span>
              {s.delta !== 0 && (
                <span className="text-xs ml-1" style={{ color: s.delta > 0 ? TYPE_COLORS.green : TYPE_COLORS.red }}>
                  ({s.delta > 0 ? "+" : ""}{s.delta})
                </span>
              )}
            </span>
          </div>
        ))}
        <div className="h-px bg-border-c my-2" />
        <div className="text-[11px] text-fg2 mb-2 flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full inline-block" style={{ background: TYPE_COLORS.green }} />
          Система за
        </div>
        {motivations.map(s => (
          <div key={s.name} className="flex items-center justify-between py-1.5 text-sm">
            <span>{s.name}</span>
            <span>
              <span className="font-semibold">{s.value > 0 ? "+" : ""}{s.value}</span>
              {s.delta !== 0 && (
                <span className="text-xs ml-1" style={{ color: s.delta > 0 ? TYPE_COLORS.green : TYPE_COLORS.red }}>
                  ({s.delta > 0 ? "+" : ""}{s.delta})
                </span>
              )}
            </span>
          </div>
        ))}
      </div>

      {sessions.length > 0 && (
        <div className="mb-3">
          <div className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-3">Сессии</div>
          {sessions.map((s: any, i: number) => {
            const sSnapshots = s.snapshots || [];
            const pre = sSnapshots.find((sn: any) => sn.phase === "pre_session");
            const post = sSnapshots.find((sn: any) => sn.phase === "post_session");
            const date = new Date(s.startedAt).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
            const statusLabel = s.status === "completed" ? "" : s.status === "abandoned" ? " (прервана)" : " (в процессе)";

            return (
              <div key={s.id} className="bg-card border border-border-c rounded-xl p-3 mb-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">#{sessions.length - i} · {date}{statusLabel}</span>
                  <span className="text-fg2 text-xs">{s.protocolType === "full_popa" ? "Полный ПОПА" : "Точечный"}</span>
                </div>
                {pre && post && (
                  <div className="text-fg2 text-xs mt-1">
                    {pre.total} → {post.total}{" "}
                    <span style={{ color: post.total - pre.total > 0 ? TYPE_COLORS.green : post.total - pre.total < 0 ? TYPE_COLORS.red : "var(--fg2)" }}>
                      ({post.total - pre.total > 0 ? "+" : ""}{post.total - pre.total})
                    </span>
                  </div>
                )}
                {pre && !post && (
                  <div className="text-fg2 text-xs mt-1">Начальный: {pre.total}</div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <button
        onClick={onStartSession}
        className="w-full p-4 rounded-[14px] border-none bg-accent text-white text-base font-semibold cursor-pointer transition-opacity hover:opacity-90 mb-2"
      >
        Начать новую сессию
      </button>
      <button
        onClick={onRescore}
        className="w-full p-3.5 rounded-[14px] border border-border-c bg-card text-fg text-[15px] font-medium cursor-pointer transition-opacity hover:opacity-90 mb-6"
      >
        Пересчитать CBES
      </button>
    </div>
  );
}

// ── Tools Protocol Select ──

function ToolsProtocolSelect({
  change,
  onBack,
  onStart,
}: {
  change: any;
  onBack: () => void;
  onStart: (protocol: string, targets: string[]) => void;
}) {
  const [targets, setTargets] = useState<string[]>([]);

  const toggleTarget = (t: string) => {
    setTargets(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]);
  };

  const structures = [
    { id: "amygdala", name: "Миндалина", value: change.cbesCortisol ?? 0 },
    { id: "entorhinal", name: "Энториальная кора", value: change.cbesGps ?? 0 },
    { id: "striatum", name: "Стриатум", value: change.cbesHabit ?? 0 },
    { id: "habenula", name: "Хабенула", value: change.cbesFailure ?? 0 },
  ];

  return (
    <div>
      <div className="py-4 flex items-center gap-3">
        <button onClick={onBack} className="w-9 h-9 rounded-full bg-bg2 border-none text-fg flex items-center justify-center cursor-pointer shrink-0 hover:opacity-70">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <h1 className="text-[28px] font-bold tracking-tight">Новая сессия</h1>
      </div>

      <div className="text-fg2 text-sm mb-4">{change.name} · CBES: {getCBESScore(change)}</div>

      <div className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-3">Система против</div>

      {structures.map(s => {
        const isSelected = targets.includes(s.id);
        const scoreColor = s.value === -2 ? TYPE_COLORS.red : s.value === -1 ? TYPE_COLORS.orange : TYPE_COLORS.green;
        return (
          <div
            key={s.id}
            onClick={() => toggleTarget(s.id)}
            className="bg-card border rounded-xl p-3 mb-2 flex items-center gap-3 cursor-pointer transition-all"
            style={{ borderColor: isSelected ? "var(--accent)" : "var(--border)" }}
          >
            <div className="w-3 h-3 rounded-full shrink-0" style={{ background: scoreColor }} />
            <div className="flex-1">
              <div className="text-sm font-medium">{s.name}</div>
            </div>
            <div className="text-sm font-bold">{s.value}</div>
            {isSelected && <div className="text-accent text-sm font-bold">✓</div>}
          </div>
        );
      })}

      <div className="text-fg2 text-xs mb-4 mt-2">Рекомендуем начать с наиболее минусовых структур.</div>

      <button
        onClick={() => onStart("full_popa", ["amygdala", "entorhinal", "striatum", "habenula"])}
        className="w-full p-4 rounded-[14px] border-none bg-accent text-white text-base font-semibold cursor-pointer transition-opacity hover:opacity-90 mb-2"
      >
        <div>Полный протокол ПОПА</div>
        <div className="text-xs opacity-80 mt-0.5">Все фазы, все структуры · ~20-30 мин</div>
      </button>

      <button
        onClick={() => targets.length > 0 && onStart("targeted", targets)}
        disabled={targets.length === 0}
        className="w-full p-4 rounded-[14px] border border-border-c bg-card text-fg text-base font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed mb-6"
      >
        <div>Точечный протокол</div>
        <div className="text-xs text-fg2 mt-0.5">
          {targets.length > 0 ? `${targets.length} структур · ~5-15 мин` : "Выберите структуры выше"}
        </div>
      </button>
    </div>
  );
}

// ── Tools CBES Scoring ──

function ToolsCbesScoring({
  title,
  onBack,
  onDone,
}: {
  title: string;
  onBack: () => void;
  onDone: (scores: Record<CbesParamId, number>) => void;
}) {
  const [scores, setScores] = useState<Record<CbesParamId, number>>({
    cortisol: 0, gps: 0, habit: 0, failure: 0, past: 0, present: 0, future: 0,
  });

  const setScore = (paramId: CbesParamId, val: number) => {
    setScores(prev => ({ ...prev, [paramId]: val }));
  };

  const resistance = CBES_PARAMS.filter(p => p.group === "resistance").reduce((s, p) => s + scores[p.id], 0);
  const motivation = CBES_PARAMS.filter(p => p.group === "motivation").reduce((s, p) => s + scores[p.id], 0);
  const total = resistance + motivation;
  const totalColor = getCbesScoreColor(total);

  return (
    <div>
      <div className="py-4 flex items-center gap-3">
        <button onClick={onBack} className="w-9 h-9 rounded-full bg-bg2 border-none text-fg flex items-center justify-center cursor-pointer shrink-0 hover:opacity-70">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <h1 className="text-[28px] font-bold tracking-tight">{title}</h1>
      </div>

      <div className="bg-card border border-border-c rounded-xl p-3 mb-4 text-sm text-fg2">
        Не смотрите на старые цифры. Считайте как будто первый раз.
      </div>

      {([
        { key: "resistance" as const, label: "Сопротивление", color: "#E24B4A" },
        { key: "motivation" as const, label: "Мотивация", color: "#1D9E75" },
      ]).map(group => (
        <div key={group.key} className="mb-4">
          <div className="text-sm font-semibold mb-3 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full inline-block" style={{ background: group.color }} />
            {group.label}
          </div>
          {CBES_PARAMS.filter(p => p.group === group.key).map(param => (
            <div key={param.id} className="mb-5">
              <div className="text-sm font-medium mb-1">{param.name}</div>
              <div className="text-xs text-fg2 mb-2">{param.desc}</div>
              <div className="flex flex-col gap-1">
                {param.options.map(([val, label]) => (
                  <label
                    key={val}
                    className="flex items-center gap-2.5 py-2 px-3 rounded-[10px] cursor-pointer text-sm transition-colors"
                    style={{ background: scores[param.id] === val ? "var(--accent-light)" : undefined }}
                  >
                    <input
                      type="radio"
                      name={`tools-cbes-${param.id}`}
                      value={val}
                      checked={scores[param.id] === val}
                      onChange={() => setScore(param.id, val)}
                      className="w-[18px] h-[18px]"
                      style={{ accentColor: "var(--accent)" }}
                    />
                    <span>{val > 0 ? "+" : ""}{val}: {label}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      ))}

      <div className="bg-card border border-border-c rounded-xl p-4 mb-4">
        <div className="flex justify-between items-center">
          <div>
            <div className="text-fg2 text-xs">Против</div>
            <div className="text-lg font-bold">{resistance}</div>
          </div>
          <div>
            <div className="text-fg2 text-xs">За</div>
            <div className="text-lg font-bold">{motivation > 0 ? "+" : ""}{motivation}</div>
          </div>
          <div>
            <div className="text-fg2 text-xs">Итого</div>
            <div className="text-lg font-bold" style={{ color: totalColor }}>{total}</div>
          </div>
        </div>
      </div>

      <button
        onClick={() => onDone(scores)}
        className="w-full p-4 rounded-[14px] border-none bg-accent text-white text-base font-semibold cursor-pointer transition-opacity hover:opacity-90 mb-6"
      >
        Продолжить
      </button>
    </div>
  );
}

// ── Tools Exercise Flow ──

function ToolsExerciseFlow({
  exercises,
  currentIndex,
  onExerciseComplete,
  onNext,
  onAbandon,
}: {
  exercises: ExerciseDef[];
  currentIndex: number;
  onExerciseComplete: (type: string, data: any, skipped: boolean) => void;
  onNext: () => void;
  onAbandon: () => void;
}) {
  const [done, setDone] = useState(false);
  const [exerciseData, setExerciseData] = useState<any>(null);

  useEffect(() => {
    setDone(false);
    setExerciseData(null);
  }, [currentIndex]);

  const ex = exercises[currentIndex];
  const phase = PHASE_NAMES[ex.phase] || ex.phase;
  const target = STRUCTURE_NAMES[ex.target] || ex.target;

  const handleComplete = useCallback((d: any) => {
    setDone(true);
    setExerciseData(d);
  }, []);

  const handleNext = () => {
    onExerciseComplete(ex.type, exerciseData, false);
    onNext();
  };

  const handleSkip = () => {
    onExerciseComplete(ex.type, null, true);
    onNext();
  };

  return (
    <div>
      <div className="py-4 flex items-center gap-3">
        <button onClick={onAbandon} className="w-9 h-9 rounded-full bg-bg2 border-none text-fg flex items-center justify-center cursor-pointer shrink-0 hover:opacity-70">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        <div className="flex-1">
          <div className="text-xs text-fg2">{phase} · {currentIndex + 1}/{exercises.length}</div>
          <div className="h-1.5 rounded bg-bg2 mt-1 overflow-hidden">
            <div
              className="h-full rounded bg-accent transition-all"
              style={{ width: `${((currentIndex + 1) / exercises.length) * 100}%` }}
            />
          </div>
        </div>
      </div>

      <div className="bg-card border border-border-c rounded-2xl p-4 mb-4">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-lg font-bold">{ex.name}</span>
        </div>
        <div className="text-fg2 text-xs mb-4">{target} · {ex.duration}</div>

        <ExerciseRenderer key={`${ex.type}-${currentIndex}`} type={ex.type} onComplete={handleComplete} />
      </div>

      <div className="flex gap-2 mb-6">
        <button
          onClick={handleSkip}
          className="flex-1 p-3.5 rounded-[14px] border border-border-c bg-card text-fg2 text-[15px] font-medium cursor-pointer"
        >
          Пропустить
        </button>
        {done && (
          <button
            onClick={handleNext}
            className="flex-1 p-3.5 rounded-[14px] border-none bg-accent text-white text-[15px] font-semibold cursor-pointer"
          >
            {currentIndex + 1 >= exercises.length ? "Завершить" : "Далее"}
          </button>
        )}
      </div>
    </div>
  );
}

// ── Exercise Renderer ──

function ExerciseRenderer({ type, onComplete }: { type: string; onComplete: (data: any) => void }) {
  switch (type) {
    case "tension_release": return <ExTensionRelease onComplete={onComplete} />;
    case "self_hug": return <ExSelfHug onComplete={onComplete} />;
    case "firefly": return <ExFirefly onComplete={onComplete} />;
    case "anchoring_routine": return <ExAnchoringRoutine onComplete={onComplete} />;
    case "stress_reaction_id": return <ExStressReactionId onComplete={onComplete} />;
    case "affect_labeling": return <ExAffectLabeling onComplete={onComplete} />;
    case "brain_hijack_checklist": return <ExBrainHijackChecklist onComplete={onComplete} />;
    case "association_cluster": return <ExAssociationCluster onComplete={onComplete} />;
    case "seagull_scream": return <ExSeagullScream onComplete={onComplete} />;
    case "emotional_wave": return <ExEmotionalWave onComplete={onComplete} />;
    case "force_field": return <ExForceField onComplete={onComplete} />;
    case "inverted_immunity": return <ExInvertedImmunity onComplete={onComplete} />;
    case "implementation_intention": return <ExImplementationIntention onComplete={onComplete} />;
    default: return <div className="text-fg2 text-sm">Упражнение не найдено</div>;
  }
}

// ── Exercise: Tension Release ──

function ExTensionRelease({ onComplete }: { onComplete: (d: any) => void }) {
  const [rep, setRep] = useState(0);
  const [step, setStep] = useState<"ready" | "tense" | "release" | "done">("ready");
  const [time, setTime] = useState(0);

  useEffect(() => {
    if (step !== "tense" && step !== "release") return;
    if (time <= 0) {
      if (step === "tense") { setStep("release"); setTime(3); }
      else {
        const next = rep + 1;
        if (next >= 3) { setStep("done"); onComplete({ reps: 3 }); }
        else { setRep(next); setStep("tense"); setTime(5); }
      }
      return;
    }
    const t = setTimeout(() => setTime(v => v - 1), 1000);
    return () => clearTimeout(t);
  }, [time, step, rep, onComplete]);

  if (step === "ready") return (
    <div className="text-center py-4">
      <p className="text-fg2 mb-4 text-sm">Сядьте удобно. Поднимите плечи к ушам и напрягите все мышцы максимально.</p>
      <button onClick={() => { setStep("tense"); setTime(5); }}
        className="px-6 py-3 rounded-xl bg-accent text-white font-semibold border-none cursor-pointer">Начать</button>
    </div>
  );
  if (step === "tense") return (
    <div className="text-center py-4">
      <div className="text-5xl font-bold mb-2" style={{ color: TYPE_COLORS.red }}>{time}</div>
      <p className="text-lg font-semibold">НАПРЯГИТЕ!</p>
      <p className="text-fg2 text-xs mt-1">Повтор {rep + 1} из 3</p>
    </div>
  );
  if (step === "release") return (
    <div className="text-center py-4">
      <div className="text-5xl font-bold mb-2" style={{ color: TYPE_COLORS.green }}>{time}</div>
      <p className="text-lg font-semibold">Расслабьте!</p>
      <p className="text-fg2 text-xs mt-1">Повтор {rep + 1} из 3</p>
    </div>
  );
  return (
    <div className="text-center py-4">
      <p className="text-lg font-semibold" style={{ color: TYPE_COLORS.green }}>Готово!</p>
    </div>
  );
}

// ── Exercise: Self Hug ──

function ExSelfHug({ onComplete }: { onComplete: (d: any) => void }) {
  const [phase, setPhase] = useState<"ready" | "holding" | "done">("ready");
  const [time, setTime] = useState(20);

  useEffect(() => {
    if (phase !== "holding" || time <= 0) return;
    const t = setTimeout(() => {
      const next = time - 1;
      setTime(next);
      if (next <= 0) { setPhase("done"); onComplete({}); }
    }, 1000);
    return () => clearTimeout(t);
  }, [time, phase, onComplete]);

  if (phase === "ready") return (
    <div className="text-center py-4">
      <p className="text-fg2 mb-4 text-sm">Обнимите себя, скрестив руки на плечах. Задержитесь в этом положении. Окситоцин снизит уровень кортизола.</p>
      <button onClick={() => setPhase("holding")} className="px-6 py-3 rounded-xl bg-accent text-white font-semibold border-none cursor-pointer">Начать</button>
    </div>
  );
  if (phase === "holding") return (
    <div className="text-center py-4">
      <div className="text-5xl font-bold mb-2" style={{ color: TYPE_COLORS.green }}>{time}</div>
      <p className="text-sm text-fg2">Дышите спокойно и глубоко</p>
    </div>
  );
  return <div className="text-center py-4"><p className="text-lg font-semibold" style={{ color: TYPE_COLORS.green }}>Готово!</p></div>;
}

// ── Exercise: Firefly (5-4-3-2-1 grounding) ──

function ExFirefly({ onComplete }: { onComplete: (d: any) => void }) {
  const steps = [
    { count: 5, sense: "вещей, которые вы видите" },
    { count: 4, sense: "звука, которые вы слышите" },
    { count: 3, sense: "ощущения, которые вы чувствуете" },
    { count: 2, sense: "запаха" },
    { count: 1, sense: "вкус" },
  ];
  const [step, setStep] = useState(0);
  const [input, setInput] = useState("");
  const [items, setItems] = useState<string[]>([]);

  const current = steps[step];
  const isLast = step >= steps.length - 1;

  const addItem = () => {
    if (!input.trim()) return;
    const next = [...items, input.trim()];
    setItems(next);
    setInput("");
    if (next.length >= current.count) {
      if (isLast) { onComplete({ items: next }); }
      else { setStep(s => s + 1); setItems([]); }
    }
  };

  return (
    <div className="py-2">
      <p className="text-sm text-fg2 mb-3">Назовите {current.count} {current.sense}</p>
      <div className="flex gap-2 mb-2">
        <input
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === "Enter" && addItem()}
          placeholder={`${items.length + 1} из ${current.count}`}
          className="flex-1 py-2 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none"
        />
        <button onClick={addItem} className="px-4 py-2 rounded-lg bg-accent text-white text-sm font-semibold border-none cursor-pointer">+</button>
      </div>
      {items.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {items.map((item, i) => <span key={i} className="px-2 py-1 rounded bg-bg2 text-xs">{item}</span>)}
        </div>
      )}
      <div className="text-xs text-fg2 mt-2">Шаг {step + 1} из {steps.length}</div>
    </div>
  );
}

// ── Exercise: Anchoring Routine ──

function ExAnchoringRoutine({ onComplete }: { onComplete: (d: any) => void }) {
  const [unchanged, setUnchanged] = useState("");
  const [critical, setCritical] = useState("");
  const canComplete = unchanged.trim() && critical.trim();

  return (
    <div className="py-2">
      <p className="text-sm text-fg2 mb-3">Определите что в вашей жизни НЕ меняется — это ваши якоря стабильности для стриатума.</p>
      <div className="mb-3">
        <label className="text-xs font-semibold text-fg2 mb-1 block">Что осталось неизменным?</label>
        <textarea value={unchanged} onChange={e => setUnchanged(e.target.value)} rows={2} placeholder="Например: утренний кофе, прогулка с собакой..."
          className="w-full py-2 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none resize-none" />
      </div>
      <div className="mb-3">
        <label className="text-xs font-semibold text-fg2 mb-1 block">Ваша критическая ежедневная рутина</label>
        <textarea value={critical} onChange={e => setCritical(e.target.value)} rows={2} placeholder="Ритуалы, которые дают опору..."
          className="w-full py-2 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none resize-none" />
      </div>
      {canComplete && (
        <button onClick={() => onComplete({ unchanged, critical })}
          className="w-full py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer">Готово</button>
      )}
    </div>
  );
}

// ── Exercise: Stress Reaction ID ──

function ExStressReactionId({ onComplete }: { onComplete: (d: any) => void }) {
  const [selected, setSelected] = useState<string | null>(null);

  const reactions = [
    { id: "freeze", name: "Замирание (Freeze)", desc: "Застываю, не могу действовать, прокрастинирую" },
    { id: "fight", name: "Борьба (Fight)", desc: "Раздражаюсь, спорю, настаиваю, агрессия" },
    { id: "flight", name: "Бегство (Flight)", desc: "Избегаю, откладываю, ухожу от темы" },
  ];

  return (
    <div className="py-2">
      <p className="text-sm text-fg2 mb-3">Как вы обычно реагируете на стресс от этого изменения?</p>
      {reactions.map(r => (
        <label
          key={r.id}
          className="block py-3 px-3 rounded-xl border-[1.5px] mb-2 cursor-pointer transition-all"
          style={{
            borderColor: selected === r.id ? "var(--accent)" : "var(--border)",
            background: selected === r.id ? "var(--accent-light)" : "var(--card)",
          }}
        >
          <input type="radio" name="stress-reaction" checked={selected === r.id}
            onChange={() => { setSelected(r.id); onComplete({ type: r.id }); }} className="hidden" />
          <div className="text-sm font-medium">{r.name}</div>
          <div className="text-xs text-fg2 mt-0.5">{r.desc}</div>
        </label>
      ))}
    </div>
  );
}

// ── Exercise: Affect Labeling ──

function ExAffectLabeling({ onComplete }: { onComplete: (d: any) => void }) {
  const [stress, setStress] = useState(5);
  const [word, setWord] = useState("");

  return (
    <div className="py-2">
      <p className="text-sm text-fg2 mb-3">Назовите эмоцию одним словом. Вербализация снижает активацию миндалины на 40-70%.</p>
      <div className="mb-4">
        <label className="text-xs font-semibold text-fg2 mb-1 block">Уровень стресса: {stress}/10</label>
        <input type="range" min="0" max="10" value={stress} onChange={e => setStress(Number(e.target.value))} className="w-full" />
      </div>
      <div className="mb-3">
        <label className="text-xs font-semibold text-fg2 mb-1 block">Назовите одним словом что вы чувствуете</label>
        <input value={word} onChange={e => setWord(e.target.value)} placeholder="Например: тревога, страх, злость..."
          className="w-full py-2.5 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none" />
      </div>
      {word.trim() && (
        <button onClick={() => onComplete({ stress_level: stress, word: word.trim() })}
          className="w-full py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer">Готово</button>
      )}
    </div>
  );
}

// ── Exercise: Brain Hijack Checklist ──

function ExBrainHijackChecklist({ onComplete }: { onComplete: (d: any) => void }) {
  const signs = [
    "Не могу ясно думать",
    "Хочу всё бросить",
    "Чувствую что это слишком",
    "Не вижу выхода",
    "Раздражаюсь на мелочи",
    "Тело напряжено",
    "Трудно сосредоточиться",
    "Хочу спрятаться",
  ];
  const [checked, setChecked] = useState<number[]>([]);

  const toggle = (i: number) => {
    setChecked(prev => prev.includes(i) ? prev.filter(x => x !== i) : [...prev, i]);
  };

  return (
    <div className="py-2">
      <p className="text-sm text-fg2 mb-3">Отметьте признаки захвата миндалиной, которые вы сейчас ощущаете.</p>
      {signs.map((s, i) => (
        <label key={i} className="flex items-center gap-2.5 py-2 px-3 rounded-lg cursor-pointer text-sm mb-1"
          style={{ background: checked.includes(i) ? "var(--accent-light)" : undefined }}>
          <input type="checkbox" checked={checked.includes(i)} onChange={() => toggle(i)}
            className="w-[18px] h-[18px]" style={{ accentColor: "var(--accent)" }} />
          <span>{s}</span>
        </label>
      ))}
      <button onClick={() => onComplete({ selected: checked.map(i => signs[i]) })}
        className="w-full py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer mt-3">
        Готово ({checked.length} из {signs.length})
      </button>
    </div>
  );
}

// ── Exercise: Association Cluster ──

function ExAssociationCluster({ onComplete }: { onComplete: (d: any) => void }) {
  const [words, setWords] = useState(["", "", ""]);
  const [classifications, setClassifications] = useState<Record<number, "tiger" | "kitten">>({});
  const [step, setStep] = useState<"words" | "classify">("words");

  const filledWords = words.filter(w => w.trim());

  if (step === "words") return (
    <div className="py-2">
      <p className="text-sm text-fg2 mb-3">Напишите 3 слова, которые ассоциируются с этим изменением.</p>
      {words.map((w, i) => (
        <input key={i} value={w} onChange={e => { const next = [...words]; next[i] = e.target.value; setWords(next); }}
          placeholder={`Слово ${i + 1}`}
          className="w-full py-2.5 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none mb-2" />
      ))}
      {filledWords.length >= 2 && (
        <button onClick={() => setStep("classify")}
          className="w-full py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer mt-1">Далее</button>
      )}
    </div>
  );

  return (
    <div className="py-2">
      <p className="text-sm text-fg2 mb-3">Каждое слово — это тигр (угроза) или котёнок (возможность)?</p>
      {filledWords.map((w, i) => (
        <div key={i} className="flex items-center gap-2 mb-2">
          <span className="text-sm font-medium flex-1">{w}</span>
          <button onClick={() => setClassifications(p => ({ ...p, [i]: "tiger" }))}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border-none cursor-pointer"
            style={{
              background: classifications[i] === "tiger" ? TYPE_COLORS.red + "30" : "var(--bg2)",
              color: classifications[i] === "tiger" ? TYPE_COLORS.red : "var(--fg2)",
            }}>
            Тигр
          </button>
          <button onClick={() => setClassifications(p => ({ ...p, [i]: "kitten" }))}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border-none cursor-pointer"
            style={{
              background: classifications[i] === "kitten" ? TYPE_COLORS.green + "30" : "var(--bg2)",
              color: classifications[i] === "kitten" ? TYPE_COLORS.green : "var(--fg2)",
            }}>
            Котёнок
          </button>
        </div>
      ))}
      {Object.keys(classifications).length >= filledWords.length && (
        <button onClick={() => onComplete({ words: filledWords, classifications })}
          className="w-full py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer mt-2">Готово</button>
      )}
    </div>
  );
}

// ── Exercise: Seagull Scream ──

function ExSeagullScream({ onComplete }: { onComplete: (d: any) => void }) {
  const [text, setText] = useState("");
  const [timer, setTimer] = useState(60);
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!active || timer <= 0) return;
    const t = setTimeout(() => setTimer(v => v - 1), 1000);
    return () => clearTimeout(t);
  }, [active, timer]);

  return (
    <div className="py-2">
      <p className="text-sm text-fg2 mb-3">Выплесните всё что чувствуете. Кричите в подушку или напишите здесь — без цензуры, без логики.</p>
      {active && <div className="text-center text-fg2 text-xs mb-2">{timer > 0 ? `${timer} сек` : "Время!"}</div>}
      <textarea value={text} onChange={e => { setText(e.target.value); if (!active) setActive(true); }}
        rows={4} placeholder="Пишите всё что приходит в голову..."
        className="w-full py-2 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none resize-none mb-3" />
      {(text.trim() || timer <= 0) && (
        <button onClick={() => onComplete({ text: text.trim() })}
          className="w-full py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer">Готово</button>
      )}
    </div>
  );
}

// ── Exercise: Emotional Wave ──

function ExEmotionalWave({ onComplete }: { onComplete: (d: any) => void }) {
  const prompts = [
    "Закройте глаза. Где в теле вы чувствуете эту эмоцию?",
    "Какой она формы? Какого цвета? Тёплая или холодная?",
    "Наблюдайте за ней. Она меняется? Растёт или уменьшается?",
    "Позвольте ей быть. Не пытайтесь изменить — просто наблюдайте.",
  ];
  const [step, setStep] = useState(0);
  const [time, setTime] = useState(15);

  useEffect(() => {
    setTime(15);
  }, [step]);

  useEffect(() => {
    if (time <= 0) return;
    const t = setTimeout(() => setTime(v => v - 1), 1000);
    return () => clearTimeout(t);
  }, [time]);

  const isLast = step >= prompts.length - 1;

  return (
    <div className="text-center py-4">
      <p className="text-sm mb-4">{prompts[step]}</p>
      <div className="text-3xl font-bold mb-4" style={{ color: time > 5 ? "var(--fg2)" : TYPE_COLORS.green }}>{time}</div>
      {time <= 0 && !isLast && (
        <button onClick={() => setStep(s => s + 1)} className="px-6 py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer">Далее</button>
      )}
      {time <= 0 && isLast && (
        <button onClick={() => onComplete({})} className="px-6 py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer">Готово</button>
      )}
      <div className="text-xs text-fg2 mt-3">Шаг {step + 1} из {prompts.length}</div>
    </div>
  );
}

// ── Exercise: Force Field Analysis ──

function ExForceField({ onComplete }: { onComplete: (d: any) => void }) {
  const [forForces, setForForces] = useState([{ name: "", strength: 2 }]);
  const [againstForces, setAgainstForces] = useState([{ name: "", strength: 2 }]);

  const addFor = () => setForForces(p => [...p, { name: "", strength: 2 }]);
  const addAgainst = () => setAgainstForces(p => [...p, { name: "", strength: 2 }]);

  const updateFor = (i: number, field: string, val: any) => {
    setForForces(p => p.map((f, j) => j === i ? { ...f, [field]: val } : f));
  };
  const updateAgainst = (i: number, field: string, val: any) => {
    setAgainstForces(p => p.map((f, j) => j === i ? { ...f, [field]: val } : f));
  };

  const filledFor = forForces.filter(f => f.name.trim());
  const filledAgainst = againstForces.filter(f => f.name.trim());

  return (
    <div className="py-2">
      <p className="text-sm text-fg2 mb-3">Перечислите силы ЗА и ПРОТИВ изменения. Оцените каждую от 1 до 5.</p>

      <div className="mb-3">
        <div className="text-xs font-semibold mb-2 flex items-center gap-1" style={{ color: TYPE_COLORS.green }}>
          <span className="w-1.5 h-1.5 rounded-full inline-block" style={{ background: TYPE_COLORS.green }} />
          Силы ЗА
        </div>
        {forForces.map((f, i) => (
          <div key={i} className="flex gap-2 mb-1.5">
            <input value={f.name} onChange={e => updateFor(i, "name", e.target.value)} placeholder="Сила..."
              className="flex-1 py-2 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none" />
            <select value={f.strength} onChange={e => updateFor(i, "strength", Number(e.target.value))}
              className="w-14 py-2 px-1 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none">
              {[1, 2, 3, 4, 5].map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
        ))}
        <button onClick={addFor} className="text-accent text-xs cursor-pointer bg-transparent border-none p-1">+ добавить</button>
      </div>

      <div className="mb-3">
        <div className="text-xs font-semibold mb-2 flex items-center gap-1" style={{ color: TYPE_COLORS.red }}>
          <span className="w-1.5 h-1.5 rounded-full inline-block" style={{ background: TYPE_COLORS.red }} />
          Силы ПРОТИВ
        </div>
        {againstForces.map((f, i) => (
          <div key={i} className="flex gap-2 mb-1.5">
            <input value={f.name} onChange={e => updateAgainst(i, "name", e.target.value)} placeholder="Сила..."
              className="flex-1 py-2 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none" />
            <select value={f.strength} onChange={e => updateAgainst(i, "strength", Number(e.target.value))}
              className="w-14 py-2 px-1 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none">
              {[1, 2, 3, 4, 5].map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
        ))}
        <button onClick={addAgainst} className="text-accent text-xs cursor-pointer bg-transparent border-none p-1">+ добавить</button>
      </div>

      {(filledFor.length > 0 || filledAgainst.length > 0) && (
        <button onClick={() => onComplete({ for: filledFor, against: filledAgainst })}
          className="w-full py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer">Готово</button>
      )}
    </div>
  );
}

// ── Exercise: Inverted Immunity to Change ──

function ExInvertedImmunity({ onComplete }: { onComplete: (d: any) => void }) {
  const [step, setStep] = useState(0);
  const [success, setSuccess] = useState("");
  const [qualities, setQualities] = useState("");
  const [futureSelf, setFutureSelf] = useState("");
  const [conflict, setConflict] = useState("");

  const steps = [
    { label: "Вспомните недавний успех", desc: "Расскажите о ситуации, где вы справились с трудностью.", value: success, setValue: setSuccess, placeholder: "Что произошло? Как вы справились?" },
    { label: "Какие качества вам помогли?", desc: "Что в вас помогло добиться успеха?", value: qualities, setValue: setQualities, placeholder: "Упорство, терпение, гибкость..." },
    { label: "Как выглядит ваше будущее я?", desc: "Представьте себя после успешного прохождения этого изменения.", value: futureSelf, setValue: setFutureSelf, placeholder: "Кем вы станете? Что будет по-другому?" },
    { label: "Есть ли конфликт?", desc: "Противоречит ли это изменение чему-то важному для вас?", value: conflict, setValue: setConflict, placeholder: "Есть ли внутреннее сопротивление? Какое?" },
  ];

  const current = steps[step];
  const isLast = step >= steps.length - 1;

  return (
    <div className="py-2">
      <div className="text-xs text-fg2 mb-1">Шаг {step + 1} из {steps.length}</div>
      <p className="text-sm font-semibold mb-1">{current.label}</p>
      <p className="text-xs text-fg2 mb-3">{current.desc}</p>
      <textarea value={current.value} onChange={e => current.setValue(e.target.value)} rows={3} placeholder={current.placeholder}
        className="w-full py-2 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none resize-none mb-3" />
      {current.value.trim() && (
        <button onClick={() => {
          if (isLast) onComplete({ success, qualities, futureSelf, conflict });
          else setStep(s => s + 1);
        }}
          className="w-full py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer">
          {isLast ? "Готово" : "Далее"}
        </button>
      )}
    </div>
  );
}

// ── Exercise: Implementation Intention ──

function ExImplementationIntention({ onComplete }: { onComplete: (d: any) => void }) {
  const [before, setBefore] = useState("");
  const [after, setAfter] = useState("");
  const [whenWhere, setWhenWhere] = useState("");
  const [addedToCalendar, setAddedToCalendar] = useState(false);

  const canComplete = before.trim() && after.trim() && whenWhere.trim();

  return (
    <div className="py-2">
      <p className="text-sm text-fg2 mb-3">Создайте намерение реализации. Это повышает вероятность выполнения с 38% до 91%.</p>
      <div className="mb-3">
        <label className="text-xs font-semibold text-fg2 mb-1 block">Что я делаю сейчас (старое поведение)</label>
        <input value={before} onChange={e => setBefore(e.target.value)} placeholder="Когда я чувствую стресс, я..."
          className="w-full py-2.5 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none" />
      </div>
      <div className="mb-3">
        <label className="text-xs font-semibold text-fg2 mb-1 block">Что я буду делать вместо этого</label>
        <input value={after} onChange={e => setAfter(e.target.value)} placeholder="Вместо этого я буду..."
          className="w-full py-2.5 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none" />
      </div>
      <div className="mb-3">
        <label className="text-xs font-semibold text-fg2 mb-1 block">Когда и где (конкретно)</label>
        <input value={whenWhere} onChange={e => setWhenWhere(e.target.value)} placeholder="Каждый день в 9:00 в офисе..."
          className="w-full py-2.5 px-3 rounded-lg border border-border-c bg-bg2 text-fg text-sm outline-none" />
      </div>
      <label className="flex items-center gap-2 py-2 cursor-pointer text-sm mb-3">
        <input type="checkbox" checked={addedToCalendar} onChange={e => setAddedToCalendar(e.target.checked)}
          className="w-[18px] h-[18px]" style={{ accentColor: "var(--accent)" }} />
        Добавлю в календарь
      </label>
      {canComplete && (
        <button onClick={() => onComplete({ before, after, whenWhere, addedToCalendar })}
          className="w-full py-2.5 rounded-xl bg-accent text-white text-sm font-semibold border-none cursor-pointer">Готово</button>
      )}
    </div>
  );
}

// ── Tools Session Summary ──

function ToolsSessionSummary({
  preScores,
  postScores,
  onClose,
}: {
  preScores: Record<CbesParamId, number>;
  postScores: Record<CbesParamId, number>;
  onClose: () => void;
}) {
  const preAgainst = preScores.cortisol + preScores.gps + preScores.habit + preScores.failure;
  const preFor = preScores.past + preScores.present + preScores.future;
  const preTotal = preAgainst + preFor;

  const postAgainst = postScores.cortisol + postScores.gps + postScores.habit + postScores.failure;
  const postFor = postScores.past + postScores.present + postScores.future;
  const postTotal = postAgainst + postFor;

  const delta = postTotal - preTotal;
  const energyFreed = Math.abs(delta) * 2;

  const structureChanges = [
    { name: "Миндалина", before: preScores.cortisol, after: postScores.cortisol },
    { name: "Энториальная кора", before: preScores.gps, after: postScores.gps },
    { name: "Стриатум", before: preScores.habit, after: postScores.habit },
    { name: "Хабенула", before: preScores.failure, after: postScores.failure },
  ];

  return (
    <div>
      <div className="py-4">
        <h1 className="text-[28px] font-bold tracking-tight">Сессия завершена</h1>
      </div>

      <div className="bg-card border border-border-c rounded-2xl p-4 mb-3 text-center">
        <div className="text-fg2 text-sm mb-3">БЫЛО → СТАЛО</div>
        <div className="flex justify-around mb-3">
          <div>
            <div className="text-fg2 text-xs">Против</div>
            <div className="text-sm">
              {preAgainst} → {postAgainst}
              <span className="ml-1 text-xs" style={{ color: postAgainst - preAgainst > 0 ? TYPE_COLORS.green : postAgainst - preAgainst < 0 ? TYPE_COLORS.red : "var(--fg2)" }}>
                ({postAgainst - preAgainst > 0 ? "+" : ""}{postAgainst - preAgainst})
              </span>
            </div>
          </div>
          <div>
            <div className="text-fg2 text-xs">За</div>
            <div className="text-sm">
              {preFor > 0 ? "+" : ""}{preFor} → {postFor > 0 ? "+" : ""}{postFor}
              <span className="ml-1 text-xs" style={{ color: postFor - preFor > 0 ? TYPE_COLORS.green : postFor - preFor < 0 ? TYPE_COLORS.red : "var(--fg2)" }}>
                ({postFor - preFor > 0 ? "+" : ""}{postFor - preFor})
              </span>
            </div>
          </div>
          <div>
            <div className="text-fg2 text-xs">Итого</div>
            <div className="text-lg font-bold" style={{ color: delta > 0 ? TYPE_COLORS.green : delta < 0 ? TYPE_COLORS.red : "var(--fg2)" }}>
              {preTotal} → {postTotal}
            </div>
          </div>
        </div>
        {delta > 0 && (
          <div className="text-sm" style={{ color: TYPE_COLORS.green }}>
            Вы освободили ~{energyFreed}% энергии
          </div>
        )}
      </div>

      <div className="bg-card border border-border-c rounded-2xl p-4 mb-4">
        <div className="text-[13px] font-semibold text-fg2 uppercase tracking-wide mb-2">Структуры</div>
        {structureChanges.map(s => {
          const d = s.after - s.before;
          return (
            <div key={s.name} className="flex items-center justify-between py-1.5 text-sm">
              <span>{s.name}</span>
              <span>
                {s.before} → {s.after}
                {d > 0 && <span className="ml-1" style={{ color: TYPE_COLORS.green }}>✓</span>}
              </span>
            </div>
          );
        })}
      </div>

      <button
        onClick={onClose}
        className="w-full p-4 rounded-[14px] border-none bg-accent text-white text-base font-semibold cursor-pointer transition-opacity hover:opacity-90 mb-6"
      >
        Закрыть
      </button>
    </div>
  );
}

// ── Placeholder Screen ──

function PlaceholderScreen({
  title,
  icon,
  sub,
}: {
  title: string;
  icon: string;
  sub: string;
}) {
  return (
    <>
      <div className="py-4 flex items-center gap-3">
        <h1 className="text-[28px] font-bold tracking-tight">{title}</h1>
      </div>
      <div className="flex flex-col items-center justify-center text-center pt-[40vh]">
        <div
          className="text-5xl mb-4 opacity-30"
          dangerouslySetInnerHTML={{ __html: icon }}
        />
        <div className="text-lg font-semibold text-fg2 mb-1">Скоро здесь</div>
        <div className="text-sm text-fg2 opacity-60">{sub}</div>
      </div>
    </>
  );
}

// ── Bottom Navigation ──

function BottomNav({
  active,
  onNavigate,
}: {
  active: Tab;
  onNavigate: (tab: Tab) => void;
}) {
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    {
      id: "checkin",
      label: "Check in",
      icon: (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="w-6 h-6"
        >
          <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
          <polyline points="22 4 12 14.01 9 11.01" />
        </svg>
      ),
    },
    {
      id: "tools",
      label: "Tools",
      icon: (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="w-6 h-6"
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      ),
    },
    {
      id: "friends",
      label: "Friends",
      icon: (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="w-6 h-6"
        >
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      ),
    },
    {
      id: "analyze",
      label: "Analyze",
      icon: (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="w-6 h-6"
        >
          <line x1="18" y1="20" x2="18" y2="10" />
          <line x1="12" y1="20" x2="12" y2="4" />
          <line x1="6" y1="20" x2="6" y2="14" />
        </svg>
      ),
    },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 bg-card border-t border-border-c flex justify-around py-2 z-50" style={{ paddingBottom: "max(8px, env(safe-area-inset-bottom))" }}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          onClick={() => onNavigate(tab.id)}
          className="flex flex-col items-center gap-0.5 py-1 px-3 border-none bg-transparent text-[10px] cursor-pointer transition-colors"
          style={{ color: active === tab.id ? "var(--accent)" : "var(--fg2)" }}
        >
          {tab.icon}
          <span>{tab.label}</span>
        </button>
      ))}
    </nav>
  );
}
